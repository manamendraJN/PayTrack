/** Turn Supabase/PostgREST errors into short, human messages. */
export function errorMessage(err: unknown): string {
  if (!err) return "Something went wrong.";
  const e = err as { code?: string; message?: string; details?: string };
  const msg = e.message ?? String(err);
  switch (e.code) {
    case "23505":
      if (msg.includes("attendance_one_per_day")) return "There is already an attendance record for that date.";
      if (msg.includes("attendance_one_open")) return "Another attendance record is still open (no check-out).";
      if (msg.includes("categories_unique_name")) return "A category with that name already exists.";
      if (msg.includes("rate_periods_unique_start")) return "A rate period already starts on that date.";
      return "That record already exists.";
    case "23503":
      return "This item is used by saved history, so it can't be deleted. Disable it instead.";
    case "23514":
      if (msg.includes("attendance_out_after_in")) return "Check-out must be after check-in.";
      if (msg.includes("attendance_max_24h")) return "A single shift cannot be longer than 24 hours.";
      if (msg.includes("transactions_sign")) return "The amount's sign doesn't match the transaction type.";
      if (msg.includes("rate_periods_ot_order")) return "Overtime level 1 must end at or after the basic hours.";
      return msg.includes("exceed") ? msg : "Some values are out of the allowed range.";
    case "PGRST301":
    case "42501":
      return "Your session has expired. Please sign in again.";
  }
  if (msg.includes("Failed to fetch") || msg.includes("NetworkError")) {
    return "Can't reach the server. Check your internet connection and try again.";
  }
  return msg;
}
