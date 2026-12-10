import type { TenantId } from '@opengewerk/domain'
import type { TenantTransaction } from '@opengewerk/platform-server'
import { and, desc, eq, isNull } from 'drizzle-orm'

import { expenses } from '../database/schema/index.js'

/** The categories the menu offers; anything else is refused. */
export const expenseCategories = [
  'material',
  'werkzeug',
  'fahrt',
  'buero',
  'sonstiges',
] as const

export const expensePayments = ['bar', 'bank', 'karte'] as const

export type ExpenseCategory = (typeof expenseCategories)[number]
export type ExpensePayment = (typeof expensePayments)[number]

export interface ExpenseInput {
  readonly spentOn: string
  readonly payee: string
  readonly purpose: string
  readonly category: ExpenseCategory
  readonly grossCents: number
  readonly vatRate: number
  readonly paymentMethod: ExpensePayment
  readonly note: string | null
}

export type Expense = typeof expenses.$inferSelect

/** A sentence for the form, shown under its button. */
export class ExpenseRefused extends Error {}

function sentence(problem: string): never {
  throw new ExpenseRefused(problem)
}

/**
 * Everything the form sends, read once and strictly: an expense is a record
 * somebody later exports, and a number that arrived as text would be written
 * as one.
 */
export function readExpense(body: unknown): ExpenseInput {
  if (typeof body !== 'object' || body === null) {
    sentence('Die Angaben fehlen.')
  }

  const source = body as Record<string, unknown>
  const string = (name: string): string => {
    const value = source[name]

    if (typeof value !== 'string' || value.trim() === '') {
      sentence(`„${name}“ fehlt.`)
    }

    return value.trim()
  }

  const spentOn = string('spentOn')

  if (!/^\d{4}-\d{2}-\d{2}$/.test(spentOn)) {
    sentence('Das Datum gehört als JJJJ-MM-TT.')
  }

  const number = (name: string): number => {
    const value = source[name]

    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      sentence(`„${name}“ gehört als ganze Zahl, die nicht negativ ist.`)
    }

    return value
  }

  const category = string('category') as ExpenseCategory

  if (!expenseCategories.includes(category)) {
    sentence('Diese Art von Ausgabe gibt es nicht.')
  }

  const paymentMethod = string('paymentMethod') as ExpensePayment

  if (!expensePayments.includes(paymentMethod)) {
    sentence('Diese Zahlungsart gibt es nicht.')
  }

  const vatRate = number('vatRate')

  if (vatRate > 30) {
    sentence('Der Steuersatz ist zu hoch.')
  }

  const note = source['note']

  return {
    spentOn,
    payee: string('payee'),
    purpose: string('purpose'),
    category,
    grossCents: number('grossCents'),
    vatRate,
    paymentMethod,
    note: typeof note === 'string' && note.trim() !== '' ? note.trim() : null,
  }
}

/** The net of a gross amount at a rate, in cents, the way a receipt reads. */
export function netOf(grossCents: number, vatRate: number): number {
  return Math.round((grossCents * 100) / (100 + vatRate))
}

export async function listExpenses(tx: TenantTransaction): Promise<readonly Expense[]> {
  return tx
    .select()
    .from(expenses)
    .where(isNull(expenses.deletedAt))
    .orderBy(desc(expenses.spentOn), desc(expenses.createdAt))
}

export async function createExpense(
  tx: TenantTransaction,
  tenantId: TenantId,
  userId: string | undefined,
  input: ExpenseInput,
): Promise<Expense> {
  const [created] = await tx
    .insert(expenses)
    .values({
      tenantId,
      spentOn: input.spentOn,
      payee: input.payee,
      purpose: input.purpose,
      category: input.category,
      netCents: netOf(input.grossCents, input.vatRate),
      vatRate: input.vatRate,
      grossCents: input.grossCents,
      paymentMethod: input.paymentMethod,
      note: input.note,
      createdBy: userId ?? null,
    })
    .returning()

  if (!created) {
    sentence('Die Ausgabe wurde nicht geschrieben.')
  }

  return created
}

export async function updateExpense(
  tx: TenantTransaction,
  id: string,
  input: ExpenseInput,
): Promise<Expense | null> {
  const [updated] = await tx
    .update(expenses)
    .set({
      spentOn: input.spentOn,
      payee: input.payee,
      purpose: input.purpose,
      category: input.category,
      netCents: netOf(input.grossCents, input.vatRate),
      vatRate: input.vatRate,
      grossCents: input.grossCents,
      paymentMethod: input.paymentMethod,
      note: input.note,
      updatedAt: new Date(),
    })
    .where(and(eq(expenses.id, id), isNull(expenses.deletedAt)))
    .returning()

  return updated ?? null
}

/** Deleted means struck out: the row stays, the list leaves it out. */
export async function deleteExpense(tx: TenantTransaction, id: string): Promise<boolean> {
  const [gone] = await tx
    .update(expenses)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(expenses.id, id), isNull(expenses.deletedAt)))
    .returning({ id: expenses.id })

  return gone !== undefined
}
