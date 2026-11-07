// /insights/:report: one report on its own screen. The reports live in ./reports; this picks one,
// titles the screen and keeps an unknown address from ending on a blank page.

import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { Screen } from '@/ui/Screen';
import { REPORTS, isReportId, type ReportId } from './catalog';
import { CalendarReport } from './reports/Calendar';
import { CashFlowReport } from './reports/CashFlow';
import { CategoriesReport } from './reports/Categories';
import { CompareReport } from './reports/Compare';
import { FlowReport } from './reports/Flow';
import { ForecastReport } from './reports/Forecast';
import { ModesReport } from './reports/Modes';
import { NetWorthReport } from './reports/NetWorth';
import { PatternsReport } from './reports/Patterns';
import { PayeesReport } from './reports/Payees';
import { SubscriptionsReport } from './reports/Subscriptions';
import { TrendReport } from './reports/Trend';
import { TripsReport } from './reports/Trips';

const BODY: Record<ReportId, () => ReactNode> = {
  categories: () => <CategoriesReport />,
  compare: () => <CompareReport />,
  trend: () => <TrendReport />,
  cashflow: () => <CashFlowReport />,
  flow: () => <FlowReport />,
  networth: () => <NetWorthReport />,
  forecast: () => <ForecastReport />,
  calendar: () => <CalendarReport />,
  patterns: () => <PatternsReport />,
  payees: () => <PayeesReport />,
  modes: () => <ModesReport />,
  subscriptions: () => <SubscriptionsReport />,
  trips: () => <TripsReport />,
};

export function ReportScreen() {
  const { report } = useParams();
  if (!isReportId(report)) {
    return (
      <Screen title="Insights" large={false} back backTo="/insights">
        <div className="card px-6 py-10 text-center">
          <h2 className="type-display text-title2">That report isn't here</h2>
          <p className="mt-1 mb-5 text-subhead text-ink-2">Pick one from Insights.</p>
          <Link to="/insights" className="inline-flex h-11 items-center rounded-full bg-tint-fill px-5 text-callout font-medium text-on-tint">
            See all reports
          </Link>
        </div>
      </Screen>
    );
  }
  const info = REPORTS[report];
  return (
    <Screen title={info.title} large={false} back backTo="/insights" width="wide">
      <div className="mx-auto max-w-[820px] pb-2">{BODY[report]()}</div>
    </Screen>
  );
}
