import { todaySummary, type TodaySummary } from "../core/phoneExtras";
import { dailyNotePath, loadConfig } from "../core/vaultConfig";
import { openVaultFs } from "../platform/vaultFs";

/** Today's note summary read straight from the vault files (the widget runs without the app). */
export async function readTodaySummary(now = new Date()): Promise<TodaySummary> {
  const fs = await openVaultFs();
  const config = await loadConfig(fs);
  const path = dailyNotePath(config, now);
  const text = (await fs.stat(path)) ? await fs.read(path) : null;
  return todaySummary(text, now);
}
