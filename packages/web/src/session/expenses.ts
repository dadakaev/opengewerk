import type { IsoDate } from '@opengewerk/domain'
import { request } from '@opengewerk/platform-web/sync'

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
