import type { TenantId } from '@opengewerk/domain'
import type { TenantTransaction } from '@opengewerk/platform-server'
import { and, desc, eq, isNull } from 'drizzle-orm'

import { expenses, files } from '../database/schema/index.js'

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

export interface ExpenseReceiptView {
  readonly name: string
  readonly mediaType: string
  readonly sizeBytes: number
}

export interface ExpenseView {
  readonly id: string
  readonly spentOn: string
  readonly payee: string
  readonly purpose: string
  readonly category: string
  readonly netCents: number
  readonly vatRate: number
  readonly grossCents: number
  readonly paymentMethod: string
  readonly note: string | null
  readonly receipt: ExpenseReceiptView | null
}

export interface ExpenseReceiptFile {
  readonly sha256: string
  readonly mediaType: string
  readonly name: string
}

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

  const grossCents = number('grossCents')

  if (grossCents <= 0) {
    sentence('Der Betrag muss größer als 0 sein.')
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
    grossCents,
    vatRate,
    paymentMethod,
    note: typeof note === 'string' && note.trim() !== '' ? note.trim() : null,
  }
}

/** The net of a gross amount at a rate, in cents, the way a receipt reads. */
export function netOf(grossCents: number, vatRate: number): number {
  return Math.round((grossCents * 100) / (100 + vatRate))
}

function toView(row: {
  expense: typeof expenses.$inferSelect
  file: { mediaType: string; sizeBytes: number } | null
}): ExpenseView {
  return {
    id: row.expense.id,
    spentOn: row.expense.spentOn,
    payee: row.expense.payee,
    purpose: row.expense.purpose,
    category: row.expense.category,
    netCents: row.expense.netCents,
    vatRate: row.expense.vatRate,
    grossCents: row.expense.grossCents,
    paymentMethod: row.expense.paymentMethod,
    note: row.expense.note,
    receipt:
      row.file === null
        ? null
        : {
            name: row.expense.receiptName ?? 'Beleg',
            mediaType: row.file.mediaType,
            sizeBytes: row.file.sizeBytes,
          },
  }
}

export async function listExpenses(tx: TenantTransaction): Promise<readonly ExpenseView[]> {
  const rows = await tx
    .select({
      expense: expenses,
      file: { mediaType: files.mediaType, sizeBytes: files.sizeBytes },
    })
    .from(expenses)
    .leftJoin(files, eq(expenses.receiptFileId, files.id))
    .where(isNull(expenses.deletedAt))
    .orderBy(desc(expenses.spentOn), desc(expenses.createdAt))

  return rows.map(toView)
}

export async function findExpense(
  tx: TenantTransaction,
  id: string,
): Promise<ExpenseView | null> {
  const [row] = await tx
    .select({
      expense: expenses,
      file: { mediaType: files.mediaType, sizeBytes: files.sizeBytes },
    })
    .from(expenses)
    .leftJoin(files, eq(expenses.receiptFileId, files.id))
    .where(and(eq(expenses.id, id), isNull(expenses.deletedAt)))
    .limit(1)

  return row ? toView(row) : null
}

export async function createExpense(
  tx: TenantTransaction,
  tenantId: TenantId,
  userId: string | undefined,
  input: ExpenseInput,
): Promise<ExpenseView> {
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

  return toView({ expense: created, file: null })
}

export async function updateExpense(
  tx: TenantTransaction,
  id: string,
  input: ExpenseInput,
): Promise<ExpenseView | null> {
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
    .returning({ id: expenses.id })

  if (!updated) {
    return null
  }

  return findExpense(tx, updated.id)
}

/** Attaches a stored receipt file to an existing expense. */
export async function attachExpenseReceipt(
  tx: TenantTransaction,
  id: string,
  fileId: string,
  receiptName: string,
): Promise<ExpenseView | null> {
  const [updated] = await tx
    .update(expenses)
    .set({
      receiptFileId: fileId as never,
      receiptName,
      updatedAt: new Date(),
    })
    .where(and(eq(expenses.id, id), isNull(expenses.deletedAt)))
    .returning({ id: expenses.id })

  if (!updated) {
    return null
  }

  return findExpense(tx, updated.id)
}

/** Detaches the receipt link from an expense (blob stays in content store). */
export async function detachExpenseReceipt(
  tx: TenantTransaction,
  id: string,
): Promise<ExpenseView | null> {
  const [updated] = await tx
    .update(expenses)
    .set({
      receiptFileId: null,
      receiptName: null,
      updatedAt: new Date(),
    })
    .where(and(eq(expenses.id, id), isNull(expenses.deletedAt)))
    .returning({ id: expenses.id })

  if (!updated) {
    return null
  }

  return findExpense(tx, updated.id)
}

/** Looks up the receipt blob metadata for streaming back to the user. */
export async function expenseReceiptFile(
  tx: TenantTransaction,
  id: string,
): Promise<ExpenseReceiptFile | null> {
  const [row] = await tx
    .select({
      sha256: files.sha256,
      mediaType: files.mediaType,
      receiptName: expenses.receiptName,
    })
    .from(expenses)
    .innerJoin(files, eq(expenses.receiptFileId, files.id))
    .where(and(eq(expenses.id, id), isNull(expenses.deletedAt)))
    .limit(1)

  if (!row) {
    return null
  }

  return {
    sha256: row.sha256,
    mediaType: row.mediaType,
    name: row.receiptName ?? 'beleg',
  }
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
