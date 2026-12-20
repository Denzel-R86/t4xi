import { expect, test, type Page } from "@playwright/test";
import { open, RIDE, stabilize } from "../visual/support/harness";
import { pickDate, pickOption, pickTime } from "../visual/support/sentence";

/**
 * Immersive Hero 3.0 (HeroVariant = immersive): gedrag dat de nieuwe presentatie
 * moet waarmaken bovenop de gedeelde boekingslogica (useSentenceBooking).
 * Draait tegen een tweede server met HERO_VARIANT=immersive
 * (playwright.behavior.config.ts → projecten "immersive-*").
 */

const hero = (page: Page) => page.locator('section[data-hero-variant="immersive"]');
const HANDOFF_KEY = "t4xi:handoff:v2";

async function chooseDesktop(page: Page, field: "Vertrek" | "Bestemming", typed: string, option: string) {
  const input = page.getByRole("combobox", { name: field });
  await input.click();
  await input.fill(typed);
  const listbox = page.locator(`#ih-${field === "Vertrek" ? "from" : "to"}-listbox`);
  await listbox.getByRole("option", { name: new RegExp(option) }).first().locator("button").click();
  await expect(listbox).toBeHidden();
}

test.describe("immersive hero @desktop", () => {
  test("één H1, transparante navigatie met alle bestemmingen, zin + CTA in de HTML", async ({ page }) => {
    await stabilize(page);
    await open(page, "/");
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(hero(page)).toHaveAttribute("data-scene", "schiphol");
    await expect(hero(page).getByRole("link", { name: "Bekijk mijn vaste prijs" })).toBeVisible();
    await page.getByRole("button", { name: /Menu/ }).click();
    const menu = page.locator("#ih-menu");
    for (const href of ["/#vloot", "/diensten", "/tarieven", "/dagtochten", "/partner", "/over-ons", "/boeken"]) {
      await expect(menu.locator(`a[href="${href}"]`)).toHaveCount(1);
    }
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(page.getByRole("button", { name: /Menu/ })).toBeFocused();
  });

  test("volledige rit: prijs met de volledige plaatsnaam, scène wisselt pas na keuze, handoff zonder adres in de URL", async ({ page }) => {
    const mocks = await stabilize(page);
    const bodies: Record<string, unknown>[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/api/pricing/quote")) bodies.push(JSON.parse(r.postData() ?? "{}"));
    });
    await open(page, "/");
    // Vrije tekst wisselt de scène niet.
    const to = page.getByRole("combobox", { name: "Bestemming" });
    await to.fill("Rotterdam The Hague");
    await expect(hero(page)).toHaveAttribute("data-scene", "schiphol");
    await to.fill("");
    await chooseDesktop(page, "Vertrek", "Almere Buiten", "Almere Buiten");
    await chooseDesktop(page, "Bestemming", "Rotterdam The Hague", "Rotterdam The Hague Airport");
    // Compacte naam in de zin, scène volgt de bevestigde bestemming.
    await expect(to).toHaveValue("Rotterdam Airport");
    await expect(hero(page)).toHaveAttribute("data-scene", "rotterdam-airport");

    await pickDate(page, RIDE.date);
    await pickTime(page, RIDE.time);
    await pickOption(page, "luggage", "1-2-koffers");
    await expect(hero(page).locator("[data-hero-price]")).toBeVisible();
    expect(mocks.quoteCalls()).toBeGreaterThan(0);
    // De quote krijgt het VOLLEDIGE adres uit de suggestie, nooit de korte weergavenaam.
    const last = bodies.at(-1) as { dropoff?: unknown };
    const dropoff = JSON.stringify(last.dropoff ?? last);
    expect(dropoff).toContain("3045 AP Rotterdam");
    expect(dropoff).not.toBe('"Rotterdam Airport"');
    // Tijd van de dag volgt de gekozen tijd (14:30 in november = dag).
    await expect(hero(page)).toHaveAttribute("data-tod", "day");

    await hero(page).getByRole("link", { name: "Boek deze rit" }).click();
    await page.waitForURL(/\/boeken\?h=1$/);
    expect(page.url()).not.toMatch(/Almere|Rotterdam|pickup=|dropoff=/i);
    const handoff = await page.evaluate((k) => sessionStorage.getItem(k), HANDOFF_KEY);
    expect(handoff).toContain("3045 AP Rotterdam");
  });

  test("kiesvensters: geen paginasprong, Escape zet de focus terug", async ({ page }) => {
    await stabilize(page);
    await open(page, "/");
    const before = await page.evaluate(() => window.scrollY);
    for (const name of ["date", "time", "passengers", "luggage"] as const) {
      const trigger = page.locator(`[data-picker="${name}"]`);
      await trigger.click();
      await expect(page.locator(`[data-picker-panel="${name}"]`)).toBeVisible();
      expect(await page.evaluate(() => window.scrollY)).toBe(before);
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    }
  });

  test("beweging: reduced motion zet de sfeerlaag uit; pauzeknop is een toggle", async ({ page }) => {
    await stabilize(page);
    await open(page, "/");
    await expect(page.locator(".ih-atmosphere")).toBeHidden();
    const toggle = page.getByRole("button", { name: "Beweging pauzeren" });
    await toggle.click();
    await expect(page.getByRole("button", { name: "Beweging hervatten" })).toHaveAttribute("aria-pressed", "true");
    await expect(hero(page)).toHaveAttribute("data-motion", "paused");
  });

  test("Engels: zin en CTA volgens de brief", async ({ page }) => {
    await stabilize(page);
    await open(page, "/en");
    await expect(hero(page)).toContainText("I'm travelling from");
    await expect(hero(page).getByRole("link", { name: "Show my fixed price" })).toBeVisible();
  });
});

test.describe("immersive hero mobiel", () => {
  test("eigen compositie: geen horizontale scroll, CTA in het eerste scherm, sheets hergebruikt", async ({ page }) => {
    await stabilize(page);
    await open(page, "/");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const cta = hero(page).getByRole("link", { name: "Bekijk mijn vaste prijs" });
    const box = await cta.boundingBox();
    const vh = page.viewportSize()!.height;
    expect(box && box.y + box.height).toBeLessThanOrEqual(vh);

    // Adres via de bestaande sheet; focus keert terug naar de plaatsknop.
    const toToken = page.locator('button[aria-controls="ih-to-sheet"]');
    await toToken.click();
    const sheet = page.locator("dialog#ih-to-sheet");
    await expect(sheet).toBeVisible();
    await sheet.getByRole("combobox").fill("Eindhoven Airport");
    await sheet.getByRole("option", { name: /Eindhoven Airport/ }).first().click();
    await expect(sheet).toBeHidden();
    await expect(toToken).toBeFocused();
    await expect(hero(page)).toHaveAttribute("data-scene", "eindhoven-airport");

    // Details via de bestaande sheet; Klaar schrijft de waarden, focus terug op de knop.
    const luggageChip = page.locator('[data-detail="luggage"]');
    await luggageChip.click();
    const details = page.locator("dialog#hero-details-sheet");
    await expect(details).toBeVisible();
    await details.locator("#hero-details-sheet-luggage").selectOption("handbagage");
    await details.getByRole("button", { name: "Klaar" }).click();
    await expect(details).toBeHidden();
    await expect(luggageChip).toBeFocused();
    await expect(luggageChip).toContainText("Handbagage");
  });

  test("aanraakdoelen ≥ 44px", async ({ page }) => {
    await stabilize(page);
    await open(page, "/");
    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".ih button, .ih a, .ih-nav button, .ih-nav a")]
        .filter((el) => el.offsetParent !== null)
        .map((el) => ({ el: el.className || el.tagName, h: el.getBoundingClientRect().height }))
        .filter((x) => x.h < 44)
    );
    expect(small).toEqual([]);
  });
});
