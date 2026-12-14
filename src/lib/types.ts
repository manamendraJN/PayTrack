import type { DayType, RatePeriodLike } from "./calc";

export interface UserSettings {
  user_id: string;
  display_name: string | null;
  currency: string;
  timezone: string;
  time_format: "12h" | "24h";
  working_days: number[];
  theme: "system" | "light" | "dark";
  /** null = not chosen yet (the device's choice applies) */
  language: "en" | "si" | null;
  created_at: string;
  updated_at: string;
}

export interface RatePeriod extends RatePeriodLike {
  id: string;
  user_id: string;
  note: string | null;
  created_at: string;
  updated_at: string;
}

export interface Attendance {
  id: string;
  user_id: string;
  work_date: string;
  check_in: string;
  check_out: string | null;
  is_manual: boolean;
  note: string | null;
  edit_reason: string | null;
  rate_period_id: string | null;
  day_type: DayType | null;
  rate1: number | null;
  rate2: number | null;
  rate3: number | null;
  basic_hours: number | null;
  ot1_until_hours: number | null;
  total_seconds: number | null;
  normal_seconds: number | null;
  ot1_seconds: number | null;
  ot2_seconds: number | null;
  normal_pay: number | null;
  ot1_pay: number | null;
  ot2_pay: number | null;
  total_pay: number | null;
  calculated_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Category {
  id: string;
  user_id: string;
  name: string;
  percentage: number;
  color: string;
  is_savings: boolean;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface MonthAllocation {
  id: string;
  closing_id: string;
  user_id: string;
  month: string;
  category_id: string;
  category_name: string;
  color: string;
  is_savings: boolean;
  percentage: number;
  amount: number;
}

export interface MonthClosing {
  id: string;
  user_id: string;
  month: string;
  working_days: number;
  total_seconds: number;
  normal_seconds: number;
  ot1_seconds: number;
  ot2_seconds: number;
  normal_pay: number;
  ot1_pay: number;
  ot2_pay: number;
  total_salary: number;
  allocated_total: number;
  unallocated: number;
  auto_finalized: boolean;
  finalized_at: string;
  month_allocations: MonthAllocation[];
}

export type TransactionType = "deposit" | "withdrawal" | "adjustment" | "transfer_in" | "transfer_out";

export interface Transaction {
  id: string;
  user_id: string;
  txn_date: string;
  for_month: string;
  category_id: string;
  type: TransactionType;
  amount: number;
  note: string | null;
  transfer_group: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuditEntry {
  id: number;
  table_name: string;
  record_id: string | null;
  action: "insert" | "update" | "delete";
  source: string;
  reason: string | null;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  changed_at: string;
  user_id: string;
  /** Who made the change; differs from user_id when a super admin did it */
  changed_by: string | null;
}
