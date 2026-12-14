import { t } from "./i18n";

/** Turn Supabase/PostgREST errors into short, human messages. */
export function errorMessage(err: unknown): string {
  if (!err) return t("Something went wrong.");
  const e = err as { code?: string; message?: string; details?: string };
  const msg = e.message ?? String(err);
  switch (e.code) {
    case "23505":
      if (msg.includes("attendance_one_open")) return t("Another attendance record is still open (no check-out).");
      if (msg.includes("categories_unique_name")) return t("A category with that name already exists.");
      if (msg.includes("rate_periods_unique_start")) return t("A rate period already starts on that date.");
      return t("That record already exists.");
    case "23P01":
      // "attendance_overlap: <readable message>"
      return msg.replace(/^attendance_overlap:\s*/, "");
    case "23503":
      return t("This item is used by saved history, so it can't be deleted. Disable it instead.");
    case "23514":
      if (msg.includes("attendance_out_after_in")) return t("Check-out must be after check-in.");
      if (msg.includes("attendance_max_24h")) return t("A single shift cannot be longer than 24 hours.");
      if (msg.includes("transactions_sign")) return t("The amount's sign doesn't match the transaction type.");
      if (msg.includes("rate_periods_ot_order")) return t("Overtime level 1 must end at or after the basic hours.");
      return msg.includes("exceed") ? msg : t("Some values are out of the allowed range.");
    case "PGRST301":
    case "42501":
      return t("Your session has expired. Please sign in again.");
  }
  if (msg.includes("Failed to fetch") || msg.includes("NetworkError")) {
    return t("Can't reach the server. Check your internet connection and try again.");
  }
  return msg;
}
