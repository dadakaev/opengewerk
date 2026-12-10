import type { IsoDate } from '@opengewerk/domain'
import { date, euros } from '@opengewerk/platform-web/format'
import { request } from '@opengewerk/platform-web/sync'

/** Receipt metadata stored alongside an expense. */
export interface ExpenseReceipt {
  readonly name: string
  readonly mediaType: string
  readonly sizeBytes: number
}

/** One row of the expense register, as the server keeps it. */
export interface Expense {
  readonly id: string
  readonly spentOn: IsoDate
  readonly payee: string
  readonly purpose: string
  readonly category: string
  readonly netCents: number
  readonly vatRate: number
  readonly grossCents: number
  readonly paymentMethod: string
  readonly note: string | null
  readonly receipt: ExpenseReceipt | null
}

export interface ExpenseInput {
  readonly spentOn: IsoDate
  readonly payee: string
  readonly purpose: string
  readonly category: string
  readonly grossCents: number
  readonly vatRate: number
  readonly paymentMethod: string
  readonly note: string | null
}

export const expenseCategoryLabels: Readonly<Record<string, string>> = {
  material: 'Material',
  werkzeug: 'Werkzeug',
  fahrt: 'Fahrt',
  buero: 'Büro',
  sonstiges: 'Sonstiges',
}

export const expensePaymentLabels: Readonly<Record<string, string>> = {
  bank: 'Bank',
  karte: 'Karte',
  bar: 'Bar',
}

export const expenseVatRates = [20, 13, 10, 0] as const

export function expenseCategoryLabel(category: string): string {
  return expenseCategoryLabels[category] ?? category
}

export function expensePaymentLabel(paymentMethod: string): string {
  return expensePaymentLabels[paymentMethod] ?? paymentMethod
}

/** Calculates net cents from gross cents and VAT rate, matching the server. */
export function expenseNetOf(grossCents: number, vatRate: number): number {
  return Math.round((grossCents * 100) / (100 + vatRate))
}

export function expenses(): Promise<readonly Expense[]> {
  return request<readonly Expense[]>('/expenses')
}

export function addExpense(input: ExpenseInput): Promise<Expense> {
  return request<Expense>('/expenses', { method: 'POST', body: JSON.stringify(input) })
}

export function changeExpense(id: string, input: ExpenseInput): Promise<Expense> {
  return request<Expense>(`/expenses/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}

export function removeExpense(id: string): Promise<void> {
  return request<void>(`/expenses/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function expenseReceiptUrl(id: string, options?: { readonly download?: boolean }): string {
  const base = `/expenses/${encodeURIComponent(id)}/receipt`

  return options?.download ? `${base}?download=1` : base
}

export function uploadExpenseReceipt(id: string, file: File): Promise<Expense> {
  const query = file.name ? `?name=${encodeURIComponent(file.name)}` : ''

  return request<Expense>(`/expenses/${encodeURIComponent(id)}/receipt${query}`, {
    method: 'PUT',
    body: file,
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
  })
}

export function removeExpenseReceipt(id: string): Promise<Expense> {
  return request<Expense>(`/expenses/${encodeURIComponent(id)}/receipt`, { method: 'DELETE' })
}

/** Shared CSV rows for expenses, used by both Ausgaben and Daten-Export. */
export function expenseCsvRows(rows: readonly Expense[]): readonly (readonly string[])[] {
  return [
    [
      'Datum',
      'Empfänger',
      'Zweck',
      'Art',
      'Netto',
      'USt-Satz',
      'USt-Betrag',
      'Brutto',
      'Bezahlt mit',
      'Beleg',
      'Notiz',
    ],
    ...rows.map((row) => [
      date(row.spentOn),
      row.payee,
      row.purpose,
      expenseCategoryLabel(row.category),
      euros(row.netCents),
      `${String(row.vatRate)} %`,
      euros(row.grossCents - row.netCents),
      euros(row.grossCents),
      expensePaymentLabel(row.paymentMethod),
      row.receipt?.name ?? '',
      row.note ?? '',
    ]),
  ]
}

/** German Excel-friendly CSV (semicolon + UTF-8 BOM). */
export function formatCsv(rows: readonly (readonly string[])[]): string {
  const quoted = rows.map((row) =>
    row
      .map((cell) => {
        const clean = cell.replaceAll('"', '""')

        return /[;"\r\n]/.test(clean) ? `"${clean}"` : clean
      })
      .join(';'),
  )

  return `\uFEFF${quoted.join('\r\n')}\r\n`
}

export function downloadCsv(filename: string, rows: readonly (readonly string[])[]) {
  const blob = new Blob([formatCsv(rows)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

/** Simple, consistent period filter shared by Ausgaben and Daten-Export. */
export type DatePeriod = 'all' | 'this-month' | 'last-month' | 'this-year' | 'last-year'

export const datePeriodOptions: readonly { readonly value: DatePeriod; readonly label: string }[] = [
  { value: 'all', label: 'Alle Zeiträume' },
  { value: 'this-month', label: 'Dieser Monat' },
  { value: 'last-month', label: 'Letzter Monat' },
  { value: 'this-year', label: 'Dieses Jahr' },
  { value: 'last-year', label: 'Letztes Jahr' },
]

export function inDatePeriod(isoDate: string | null | undefined, period: DatePeriod): boolean {
  if (period === 'all') {
    return true
  }

  if (!isoDate || isoDate.length < 7) {
    return false
  }

  const now = new Date()
  const year = now.getFullYear()
  const month = now.getMonth() + 1
  const pad = (n: number) => String(n).padStart(2, '0')

  if (period === 'this-month') {
    return isoDate.startsWith(`${String(year)}-${pad(month)}`)
  }

  if (period === 'last-month') {
    const prevYear = month === 1 ? year - 1 : year
    const prevMonth = month === 1 ? 12 : month - 1

    return isoDate.startsWith(`${String(prevYear)}-${pad(prevMonth)}`)
  }

  if (period === 'this-year') {
    return isoDate.startsWith(`${String(year)}-`)
  }

  return isoDate.startsWith(`${String(year - 1)}-`)
}
