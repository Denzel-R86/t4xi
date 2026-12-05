import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { durationLine } from "@/lib/notifications/duration-line";
import { renderCustomerText, renderOpsText } from "@/lib/notifications/booking-email-text";
import type { BookingEmailData } from "@/lib/notifications/booking-email";

const BOOKING: BookingEmailData = {
  bookingRef: "T4XI-TEST-1",
  rideType: "enkel",
  pickup: "Damrak 1, Amsterdam",
  dropoff: "Keukenhof, Lisse",
  date: "2027-04-15",
  time: "09:00",
  vehicle: null,
  persons: 2,
  luggage: null,
  flightNumber: null,
  flightDirection: null,
  price: 437,
  currency: "EUR",
  quoteOnRequest: false,
  returnApplied: false,
  customerName: "Test",
  customerPhone: "+31600000000",
  customerEmail: "test@example.invalid",
  locale: "nl",
};

test("duurproduct: dienst, vorm, duur en extra-uurprijs in één regel (NL en EN)", () => {
  const dayTrip = { type: "day_trip", mode: "driver_stays", hours: 3, extraHourPriceCents: 5_900 } as const;
  assert.match(durationLine(dayTrip, "nl"), /^Dagtocht · chauffeur blijft beschikbaar · 3 uur verblijf · extra uur €\s?59 \(vooraf te boeken\)$/);
  assert.match(durationLine(dayTrip, "en"), /^Day trip · driver stays available · 3 hours at the destination · extra hour €59 \(booked in advance\)$/);
  const wedding = { type: "wedding", mode: null, hours: 4.5, extraHourPriceCents: 7_100 } as const;
  assert.match(durationLine(wedding, "nl"), /^Bruiloft · 4,5 uur chauffeursdienst · extra uur €\s?71 \(vooraf te boeken\)$/);
});

test("boekingsmails tonen het duurproduct aan klant en operations; gewone rit ongewijzigd", () => {
  const withProduct: BookingEmailData = {
    ...BOOKING,
    durationProduct: { type: "day_trip", mode: "driver_stays", hours: 3, extraHourPriceCents: 5_900 },
  };
  assert.match(renderCustomerText(withProduct), /Dienst: Dagtocht · chauffeur blijft beschikbaar · 3 uur verblijf/);
  assert.match(renderOpsText(withProduct, new Date("2027-04-01T10:00:00Z")), /Dienst: Dagtocht · chauffeur blijft beschikbaar/);
  assert.doesNotMatch(renderCustomerText(BOOKING), /Dienst:/);
  // De boekingsroute geeft het product uit de gevalideerde snapshot door, nooit uit de client.
  const route = readFileSync("app/api/bookings/route.ts", "utf8");
  assert.match(route, /durationProduct = outcome\.durationProduct;/);
});
