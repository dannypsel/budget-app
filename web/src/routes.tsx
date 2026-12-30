import TransactionReviewPage from '@/pages/TransactionReviewPage'
import ReviewPage from '@/pages/ReviewPage'
import PlanPage from '@/pages/PlanPage'
import WealthPage from '@/pages/WealthPage'
import { Navigate, Route } from 'react-router-dom'
import AccountDetailPage from '@/pages/AccountDetailPage'
import AccountsPage from '@/pages/AccountsPage'
import AllTransactionsPage from '@/pages/AllTransactionsPage'
import BudgetsPage from '@/pages/BudgetsPage'
import ChurnCardDetailPage from '@/pages/ChurnCardDetailPage'
import ChurningPage from '@/pages/ChurningPage'
import DiscretionaryPage from '@/pages/DiscretionaryPage'
import RecurringChargesPage from '@/pages/RecurringChargesPage'
import ReportsPage from '@/pages/ReportsPage'
import RewardsPage from '@/pages/RewardsPage'
import SeparateAccountDetailPage from '@/pages/SeparateAccountDetailPage'
import SettingsPage from '@/pages/SettingsPage'
import DashboardPage from '@/pages/DashboardPage'

/** Children of the AppLayout route. */
export const AppRouteTable = (
  <>
    <Route path="/" element={<DashboardPage />} />
    <Route path="/spending-plan" element={<PlanPage />} />
    <Route path="/watchlist" element={<ReviewPage section="Watchlists" />} />
    <Route path="/transactions/review" element={<TransactionReviewPage />} />
    <Route path="/transactions/statements" element={<ReviewPage section="Statements" />} />
    <Route path="/accounts/archive" element={<ReviewPage section="Accounts" />} />
    <Route path="/review" element={<ReviewPage />} />
    <Route path="/wealth" element={<WealthPage />} />
    <Route path="/accounts" element={<AccountsPage />} />
    <Route path="/accounts/separate/:id" element={<SeparateAccountDetailPage />} />
    <Route path="/accounts/:accountId" element={<AccountDetailPage />} />
    {/* Import CSV is disabled — redirects to home. */}
    <Route path="/import" element={<Navigate to="/" replace />} />
    <Route path="/add-transaction" element={<Navigate to="/transactions?tab=add-transaction" replace />} />
    <Route path="/transfer" element={<Navigate to="/transactions?tab=transfers" replace />} />
    <Route path="/transfers/review" element={<Navigate to="/transactions?tab=transfers" replace />} />
    <Route path="/transactions" element={<AllTransactionsPage />} />
    <Route path="/recurring" element={<RecurringChargesPage />} />
    <Route path="/reports" element={<ReportsPage />} />
    <Route path="/budgets" element={<BudgetsPage />} />
    <Route path="/retirement" element={<Navigate to="/" replace />} />
    <Route path="/rewards" element={<RewardsPage />} />
    <Route path="/discretionary" element={<DiscretionaryPage />} />
    <Route path="/churning" element={<ChurningPage />} />
    <Route path="/churning/:cardId" element={<ChurnCardDetailPage />} />
    <Route path="/settings" element={<SettingsPage />} />
  </>
)
