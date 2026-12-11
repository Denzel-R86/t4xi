import assert from "node:assert/strict";
import { test } from "node:test";
import { pdfDurationLines, renderBookingConfirmationPdf } from "./booking-confirmation-pdf";
import type { BookingEmailData } from "@/lib/notifications/booking-email";

const BASE = {
  bookingRef: "T4X-TEST",
  customerName: "Test Klant",
  pickup: "Station Amsterdam Centraal, Amsterdam",
  dropoff: "Keukenhof, Lisse",
  date: "2027-04-10",
  time: "09:00",
  persons: 2,
  luggage: "handbagage",
  price: 437,
  currency: "EUR",
  locale: "nl",
} as unknown as BookingEmailData;

const pdfText = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");

test("PDF-bevestiging toont dienst, vorm, duur en extra uur van een duurproduct", () => {
  const data = { ...BASE, durationProduct: { type: "day_trip", mode: "driver_stays", hours: 3.5, extraHourPriceCents: 5900 } } as BookingEmailData;
  assert.deepEqual(pdfDurationLines(data), ["Dagtocht · chauffeur blijft beschikbaar", "3,5 uur verblijf · extra uur EUR 59 (vooraf te boeken)"]);
  const text = pdfText(renderBookingConfirmationPdf(data));
  assert.match(text, /\(Dienst\)/);
  assert.match(text, /Dagtocht/);
  assert.match(text, /3,5 uur verblijf/);
  assert.match(text, /extra uur EUR 59/);
  assert.doesNotMatch(text, /\?\s?59/, "geen onleesbaar euroteken");
});

test("uurdienst (zonder vorm) in het Engels", () => {
  const data = { ...BASE, locale: "en", durationProduct: { type: "hourly", mode: null, hours: 3, extraHourPriceCents: 7100 } } as BookingEmailData;
  assert.deepEqual(pdfDurationLines(data), ["Chauffeur by the hour", "3 chauffeur hours · extra hour EUR 71 (booked in advance)"]);
  assert.match(pdfText(renderBookingConfirmationPdf(data)), /\(Service\)/);
});

test("gewone rit: geen dienstregel, prijs op de vertrouwde plek", () => {
  assert.equal(pdfDurationLines(BASE), null);
  const text = pdfText(renderBookingConfirmationPdf(BASE));
  assert.doesNotMatch(text, /\(Dienst\)/);
  assert.match(text, /1 0 0 1 210 234 Tm \(EUR 437.00\)/);
});

test("tweede bestemming staat in de PDF bij de duur", () => {
  const data = { ...BASE, durationProduct: { type: "day_trip", mode: "driver_stays", hours: 4, extraHourPriceCents: 5900, via: "Plein, Den Haag" } } as BookingEmailData;
  assert.deepEqual(pdfDurationLines(data), ["Dagtocht · chauffeur blijft beschikbaar", "ook naar Plein, Den Haag · 4 uur verblijf · extra uur EUR 59 (vooraf te boeken)"]);
});
