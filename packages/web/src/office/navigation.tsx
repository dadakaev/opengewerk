import type { NavigationGroup } from '@opengewerk/platform-web/office'
import { Calendar, CalendarRange, Download, FileText, Receipt, Users, Wallet } from 'lucide-react'

import { useMay } from '../app/queries.js'

/**
 * The menu of this installation, reduced to the work a service business does
 * every day: who it works for, what is planned, and what was written.
 *
 * Everything else the software can do stays reachable by its address; the
 * entries are a courtesy and not the gate, the routes ask the membership on
 * every request.
 */
export function useNavigation(): readonly NavigationGroup[] {
  const readsDocuments = useMay('document.read')
  const readsPayments = useMay('payment.read')

  return [
    {
      title: 'Arbeit',
      entries: [
        { to: '/', label: 'Kontakte', icon: Users, also: ['/kunden'] },
        { to: '/plantafel', label: 'Termine', icon: CalendarRange },
        { to: '/auftraege', label: 'Projekte', icon: Calendar, also: ['/termine'] },
        ...(readsDocuments
          ? [
              { to: '/angebote', label: 'Angebote', icon: FileText },
              { to: '/rechnungen', label: 'Rechnungen', icon: Receipt },
            ]
          : []),
        ...(readsPayments ? [{ to: '/ausgaben', label: 'Ausgaben', icon: Wallet }] : []),
        { to: '/export', label: 'Daten-Export', icon: Download },
      ],
    },
  ]
}
