/**
 * Hulpjes voor GET /api/pricing/health (2026-12-01).
 *
 * Aanleiding: Supabase weigerde af en toe één van de vijf gelijktijdige
 * leesvragen met 401 `PGRST303`. De controle gaf dan vals alarm terwijl het
 * afstand-tarief gezond was, en de echte foutcode bleef onzichtbaar.
 */

/**
 * Voert `run` uit; bij een fout precies één keer opnieuw na `delayMs`, tenzij
 * `shouldRetry` de fout uitsluit (bijv. een time-out: dan is het gezamenlijke
 * querybudget al op en zou een tweede poging alleen extra databasebelasting
 * zijn).
 */
export async function withOneRetry<T>(
  run: () => Promise<T>,
  delayMs: number,
  shouldRetry: (error: unknown) => boolean = () => true
): Promise<{ ok: true; value: T; attempts: 1 | 2 } | { ok: false; error: unknown; attempts: 1 | 2 }> {
  try {
    return { ok: true, value: await run(), attempts: 1 };
  } catch (first) {
    if (!shouldRetry(first)) return { ok: false, error: first, attempts: 1 };
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    try {
      return { ok: true, value: await run(), attempts: 2 };
    } catch (error) {
      return { ok: false, error, attempts: 2 };
    }
  }
}

/**
 * Alleen een korte, veilige foutcode doorgeven (bijv. `PGRST303`), nooit de
 * vrije foutmelding: die kan querydetails bevatten.
 */
export function safeErrorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Za-z0-9_]{1,24}$/.test(code) ? code : "unknown";
}
