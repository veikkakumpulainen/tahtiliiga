// Keeps a participation fee's status in step with Stripe.
// Deploy: supabase functions deploy stripe-webhook
// Secrets needed (supabase secrets set ...): STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET
// (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically by Supabase.)
//
// Events the Stripe webhook endpoint must send (Stripe Dashboard -> Developers
// -> Webhooks -> the endpoint -> events):
//   checkout.session.completed
//   checkout.session.async_payment_succeeded
//   checkout.session.async_payment_failed
//   charge.refunded
//
// The payment link carries our payments row id as client_reference_id
// (src/lib/stripe.ts), which is how a Stripe event finds its row.

import Stripe from "npm:stripe@17";
import { createClient } from "npm:@supabase/supabase-js@2";

const stripeSecretKey = Deno.env.get("STRIPE_SECRET_KEY");
const webhookSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

if (!stripeSecretKey || !webhookSecret || !supabaseUrl || !serviceRoleKey) {
  throw new Error("stripe-webhook is missing required environment variables");
}

const stripe = new Stripe(stripeSecretKey);
const supabase = createClient(supabaseUrl, serviceRoleKey);

type PaymentUpdate = { payment_status: "paid" | "failed" | "refunded"; paid_at?: string; amount?: number };

// Updates our payments row. A refunded payment never goes back to paid or
// failed: Stripe retries old events, and a late "completed" must not undo a
// refund.
async function updatePayment(paymentId: string, update: PaymentUpdate) {
  let query = supabase.from("payments").update(update).eq("id", paymentId);
  if (update.payment_status !== "refunded") query = query.neq("payment_status", "refunded");
  // Failing only applies to a payment that hasn't gone through.
  if (update.payment_status === "failed") query = query.neq("payment_status", "paid");
  const { error } = await query;
  return error;
}

// Paid only when Stripe says the money is there. checkout.session.completed
// also fires for delayed methods (e.g. bank transfers) with payment_status
// "unpaid"; those are settled later by async_payment_succeeded/failed.
function paidUpdate(session: Stripe.Checkout.Session): PaymentUpdate | null {
  if (session.payment_status !== "paid" && session.payment_status !== "no_payment_required") return null;
  const amount = typeof session.amount_total === "number" ? session.amount_total / 100 : undefined;
  return { payment_status: "paid", paid_at: new Date().toISOString(), ...(amount !== undefined ? { amount } : {}) };
}

// A refund event is about a charge; its checkout session (and so our row id)
// is found through the charge's payment intent.
async function paymentIdForCharge(charge: Stripe.Charge): Promise<string | null> {
  const paymentIntentId = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  if (!paymentIntentId) return null;
  const sessions = await stripe.checkout.sessions.list({ payment_intent: paymentIntentId, limit: 1 });
  return sessions.data[0]?.client_reference_id ?? null;
}

Deno.serve(async (req) => {
  const signature = req.headers.get("stripe-signature");
  if (!signature) return new Response("Missing stripe-signature header", { status: 400 });

  const body = await req.text();
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(body, signature, webhookSecret);
  } catch (error) {
    return new Response(`Webhook signature verification failed: ${(error as Error).message}`, { status: 400 });
  }

  let paymentId: string | null = null;
  let update: PaymentUpdate | null = null;

  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object as Stripe.Checkout.Session;
      paymentId = session.client_reference_id;
      update = paidUpdate(session);
      break;
    }
    case "checkout.session.async_payment_failed": {
      const session = event.data.object as Stripe.Checkout.Session;
      paymentId = session.client_reference_id;
      update = { payment_status: "failed" };
      break;
    }
    case "charge.refunded": {
      // Only a full refund un-pays the fee; a partial one (e.g. a goodwill
      // discount) leaves the player paid.
      const charge = event.data.object as Stripe.Charge;
      if (charge.refunded) {
        paymentId = await paymentIdForCharge(charge);
        update = { payment_status: "refunded" };
      }
      break;
    }
  }

  if (paymentId && update) {
    const error = await updatePayment(paymentId, update);
    if (error) {
      console.error(`Failed to set payment ${paymentId} ${update.payment_status}`, error);
      // 500 makes Stripe retry the event later.
      return new Response("Database update failed", { status: 500 });
    }
  }

  return new Response("ok", { status: 200 });
});
