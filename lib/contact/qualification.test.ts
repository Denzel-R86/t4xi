import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { POST as submitLead } from "@/app/api/leads/route";
import {
  SERVICE_TYPES,
  showsExtendedDetails,
  showsServiceType,
  showsTripDetails,
} from "@/lib/contact/prefill";

// Kwalificatievragen in het contactformulier: contextafhankelijk, optioneel en
// server-side gevalideerd. Een eenvoudige transfer blijft kort; dagtochten,
// uurproducten, groepen, meerdaagse ritten en bruiloften vragen ook dagen,
// uren en een indicatief budget, zodat een aanvraag bij het eerste contact
// beoordeeld kan worden.

const nl = JSON.parse(readFileSync("messages/nl.json", "utf8"));
const en = JSON.parse(readFileSync("messages/en.json", "utf8"));

let sequence = 0;
function request(body: Record<string, unknown>): Request {
  return new Request("https://www.t4xi.nl/api/leads", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-forwarded-for": `198.51.100.${++sequence}`,
      "user-agent": "contact-qualification-test",
    },
    body: JSON.stringify(body),
  });
}

function body(overrides: Record<string, unknown>) {
  return {
    kind: "contact-private",
    audience: "private",
    locale: "nl",
    name: "Sam Tester",
    email: "sam@example.com",
    phone: "",
    company: "",
    topic: "privateEvent",
    message: "Een vraag met voldoende lengte voor de test.",
    website: "",
    fields: [{ label: "Naam", value: "Sam Tester" }],
    ...overrides,
  };
}

async function withFakeMail(run: (mails: Array<Record<string, unknown>>) => Promise<void>) {
  const previousFetch = globalThis.fetch;
  const previousKey = process.env.RESEND_API_KEY;
  const previousAppEnv = process.env.APP_ENV;
  const mails: Array<Record<string, unknown>> = [];
  process.env.RESEND_API_KEY = "re_contact_test_only";
  process.env.APP_ENV = "production";
  globalThis.fetch = async (_input, init) => {
    mails.push(JSON.parse(String(init?.body)));
    return new Response("{}", { status: 200 });
  };
  try {
    await run(mails);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previousKey;
    if (previousAppEnv === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = previousAppEnv;
  }
}

test("contextregels: een luchthaventransfer vraagt alleen reizigers en datum", () => {
  assert.equal(showsTripDetails("privateAirport"), true);
  assert.equal(showsServiceType("privateAirport"), false);
  assert.equal(showsExtendedDetails("privateAirport", "dayTrip"), false);
});

test("contextregels: dagtocht, uur, groep, meerdaags en bruiloft vragen dagen, uren en budget", () => {
  for (const type of ["dayTrip", "hourly", "group", "multiDay", "wedding"]) {
    assert.equal(showsExtendedDetails("privateEvent", type), true, type);
    assert.equal(showsExtendedDetails("businessEvent", type), true, type);
  }
  assert.equal(showsExtendedDetails("privateEvent", "transfer"), false);
  assert.equal(showsExtendedDetails("privateEvent", ""), false);
});

test("contextregels: 'anders'-onderwerpen blijven zonder extra velden", () => {
  for (const topic of ["privateOther", "businessOther", "businessAgreement"]) {
    assert.equal(showsTripDetails(topic), false, topic);
    assert.equal(showsServiceType(topic), false, topic);
  }
});

test("server: kwalificatievelden van een dagtocht komen in de interne aanvraagmail", async () => {
  await withFakeMail(async (mails) => {
    const response = await submitLead(request(body({
      topic: "privateEvent",
      passengers: "5",
      period: "24–26 december",
      serviceType: "dayTrip",
      days: "3",
      hoursPerDay: "8",
      budget: "1000",
    })));
    assert.equal(response.status, 201);
    const html = String(mails[0].html);
    assert.match(html, /Aantal reizigers/);
    assert.match(html, /24–26 december/);
    assert.match(html, /Dagtocht/);
    assert.match(html, /Aantal dagen/);
    assert.match(html, /Uren per dag/);
    assert.match(html, /Indicatief totaalbudget/);
  });
});

test("server: velden die niet bij het onderwerp horen, worden genegeerd", async () => {
  await withFakeMail(async (mails) => {
    const response = await submitLead(request(body({
      topic: "privateAirport",
      passengers: "2",
      serviceType: "dayTrip",
      days: "3",
      budget: "1000",
    })));
    assert.equal(response.status, 201);
    const html = String(mails[0].html);
    assert.match(html, /Aantal reizigers/);
    assert.doesNotMatch(html, /Soort dienst/);
    assert.doesNotMatch(html, /Aantal dagen/);
    assert.doesNotMatch(html, /totaalbudget/);
  });
});

test("server: ongeldige kwalificatiewaarden weigeren de aanvraag", async () => {
  const invalid = [
    { passengers: "abc" },
    { passengers: "0" },
    { passengers: "51" },
    { days: "15", serviceType: "dayTrip" },
    { hoursPerDay: "-1", serviceType: "hourly" },
    { budget: "1e9", serviceType: "group" },
    { serviceType: "helicopter" },
    { period: "x".repeat(81) },
  ];
  await withFakeMail(async (mails) => {
    for (const extra of invalid) {
      const response = await submitLead(request(body(extra)));
      assert.equal(response.status, 400, JSON.stringify(extra));
      assert.deepEqual(await response.json(), { ok: false, error: "invalid_contact_details" });
    }
    assert.equal(mails.length, 0);
  });
});

test("server: een aanvraag zonder kwalificatievelden werkt zoals voorheen", async () => {
  await withFakeMail(async (mails) => {
    const response = await submitLead(request(body({ topic: "privateOther" })));
    assert.equal(response.status, 201);
    assert.doesNotMatch(String(mails[0].html), /Aantal reizigers|Soort dienst/);
  });
});

test("teksten: alle nieuwe labels en diensttypen bestaan in NL en EN", () => {
  for (const messages of [nl, en]) {
    const form = messages.contact.form;
    for (const key of [
      "passengersLabel", "periodLabel", "periodPlaceholder", "serviceTypeLabel",
      "serviceTypePlaceholder", "daysLabel", "hoursLabel", "budgetLabel", "budgetHint",
    ]) {
      assert.equal(typeof form[key], "string", key);
    }
    for (const type of SERVICE_TYPES) {
      assert.equal(typeof form.serviceTypes[type], "string", type);
    }
  }
});
