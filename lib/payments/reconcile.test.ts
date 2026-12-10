import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mapIntentToStatus, reconcilePayment, type ReconcileDeps, type IntentSnapshot } from "@/lib/payments/reconcile";

const PI = "pi_test_123";
const routeSrc = readFileSync("app/api/payments/status/route.ts", "utf8");

function deps(intent: IntentSnapshot | Error, rpc: string | Error = "ok") {
  const calls: Parameters<ReconcileDeps["processEvent"]>[0][] = [];
  const d: ReconcileDeps = {
    retrieveIntent: async (id) => {
      assert.equal(id, PI);
      if (intent instanceof Error) throw intent;
      return intent;
    },
    processEvent: async (args) => {
      calls.push(args);
      if (rpc instanceof Error) throw rpc;
      return rpc;
    },
    now: () => 1700000000000,
  };
  return { d, calls };
}

test("mapIntentToStatus: alleen eenduidige Stripe-statussen tellen", () => {
  assert.equal(mapIntentToStatus({ id: PI, status: "succeeded" }), "paid");
  assert.equal(mapIntentToStatus({ id: PI, status: "processing" }), "processing");
  assert.equal(mapIntentToStatus({ id: PI, status: "canceled" }), "canceled");
  assert.equal(mapIntentToStatus({ id: PI, status: "requires_payment_method", last_payment_error: { code: "payment_failed" } }), "failed");
  // nog geen poging, of klant is bezig: niets wijzigen
  assert.equal(mapIntentToStatus({ id: PI, status: "requires_payment_method", last_payment_error: null }), null);
  assert.equal(mapIntentToStatus({ id: PI, status: "requires_action" }), null);
  assert.equal(mapIntentToStatus({ id: PI, status: "requires_confirmation" }), null);
});

test("mislukte iDEAL zonder webhook: pending → failed via dezelfde RPC", async () => {
  const { d, calls } = deps({ id: PI, status: "requires_payment_method", last_payment_error: { code: "payment_failed" }, currency: "eur" }, "failed");
  const r = await reconcilePayment({ payment_status: "pending", stripe_payment_intent_id: PI }, d);
  assert.deepEqual(r, { reconciled: true, outcome: "failed", status: "failed" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].newStatus, "failed");
  assert.equal(calls[0].paymentIntentId, PI);
  assert.match(calls[0].eventId, /^reconcile:pi_test_123:failed:\d+$/);
});

test("geslaagde betaling zonder webhook: ontvangen bedrag gaat mee voor de bedragcontrole in de RPC", async () => {
  const { d, calls } = deps({ id: PI, status: "succeeded", amount_received: 5000, currency: "eur" }, "paid");
  const r = await reconcilePayment({ payment_status: "pending", stripe_payment_intent_id: PI }, d);
  assert.equal(r.reconciled && r.outcome, "paid");
  assert.equal(calls[0].amountReceivedCents, 5000);
  assert.equal(calls[0].currency, "eur");
});

test("oude 'failed' uit een eerdere poging wordt 'paid' als Stripe nu succes meldt", async () => {
  const { d, calls } = deps({ id: PI, status: "succeeded", amount_received: 5000, currency: "eur" }, "paid");
  const r = await reconcilePayment({ payment_status: "failed", stripe_payment_intent_id: PI }, d);
  assert.equal(r.reconciled, true);
  assert.equal(calls[0].newStatus, "paid");
});

test("bedragverschil: de RPC weigert, de uitkomst wordt doorgegeven en niets telt als betaald", async () => {
  const { d } = deps({ id: PI, status: "succeeded", amount_received: 100, currency: "eur" }, "amount_mismatch");
  const r = await reconcilePayment({ payment_status: "pending", stripe_payment_intent_id: PI }, d);
  assert.deepEqual(r, { reconciled: true, outcome: "amount_mismatch", status: "paid" });
});

test("definitieve of ongekoppelde statussen: Stripe wordt niet bevraagd", async () => {
  for (const row of [
    { payment_status: "paid", stripe_payment_intent_id: PI },
    { payment_status: "canceled", stripe_payment_intent_id: PI },
    { payment_status: "unpaid", stripe_payment_intent_id: PI },
    { payment_status: "pending", stripe_payment_intent_id: null },
  ]) {
    let asked = false;
    const r = await reconcilePayment(row, {
      retrieveIntent: async () => { asked = true; throw new Error("mag niet"); },
      processEvent: async () => { throw new Error("mag niet"); },
    });
    assert.deepEqual(r, { reconciled: false, reason: "not_reconcilable" });
    assert.equal(asked, false);
  }
});

test("geen verschil, Stripe-fout, andere PaymentIntent of RPC-fout: status blijft staan", async () => {
  let x = deps({ id: PI, status: "processing" });
  assert.deepEqual(await reconcilePayment({ payment_status: "processing", stripe_payment_intent_id: PI }, x.d), { reconciled: false, reason: "no_change" });
  assert.equal(x.calls.length, 0);

  x = deps({ id: PI, status: "requires_action" });
  assert.deepEqual(await reconcilePayment({ payment_status: "pending", stripe_payment_intent_id: PI }, x.d), { reconciled: false, reason: "no_change" });

  x = deps(new Error("netwerk"));
  assert.deepEqual(await reconcilePayment({ payment_status: "pending", stripe_payment_intent_id: PI }, x.d), { reconciled: false, reason: "stripe_error" });

  x = deps({ id: "pi_ander", status: "succeeded", amount_received: 5000, currency: "eur" });
  assert.deepEqual(await reconcilePayment({ payment_status: "pending", stripe_payment_intent_id: PI }, x.d), { reconciled: false, reason: "stripe_error" });
  assert.equal(x.calls.length, 0);

  x = deps({ id: PI, status: "canceled" }, new Error("db"));
  assert.deepEqual(await reconcilePayment({ payment_status: "pending", stripe_payment_intent_id: PI }, x.d), { reconciled: false, reason: "rpc_error" });
});

test("route: verificatie gebruikt de webhook-RPC, de factuur via de ontdubbelde claim, en de respons blijft gewhitelist", () => {
  assert.match(routeSrc, /reconcilePayment\(/);
  assert.match(routeSrc, /rpc\("process_stripe_payment_event"/);
  assert.match(routeSrc, /paymentIntents\.retrieve\(id\)/);
  assert.match(routeSrc, /result\.outcome === "paid"[\s\S]*trySendInvoice\(/);
  assert.match(routeSrc, /isStripeConfigured\(\)/);
  assert.doesNotMatch(routeSrc, /redirect_status/);
  assert.match(routeSrc, /json\(200, shapeStatusResponse\(row as BookingStatusRow, conversionIdFor\(bookingId\)\)\)/);
});
