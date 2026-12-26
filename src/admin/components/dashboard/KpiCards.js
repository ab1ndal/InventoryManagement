import React from "react";
import { formatINR } from "../../../utility/formatCurrency";
import { aggregateKpis, pctChange, badgeFor } from "../../../utility/dashboardData";

const toneClass = {
  good: "text-green-600 bg-green-50",
  bad: "text-red-600 bg-red-50",
  neutral: "text-gray-500 bg-gray-100",
};

function Badge({ change, inverse }) {
  const b = badgeFor(change, { inverse });
  const pct = change === null ? "" : ` ${Math.abs(change).toFixed(0)}%`;
  return (
    <span className={`text-xs font-medium px-1.5 py-0.5 rounded ${toneClass[b.tone]}`}>
      {b.symbol}{pct}
    </span>
  );
}

// Shown target 50-65%: below it is amber, a loss is red.
const MARGIN_TARGET_LOW = 50;
const marginTone = (margin) =>
  margin < 0 ? "bg-red-50 border-red-300" : margin < MARGIN_TARGET_LOW ? "bg-amber-50 border-amber-300" : "bg-white border-gray-200";

function Card({ title, value, subtitle, tone = "bg-white border-gray-200", children }) {
  return (
    <div className={`min-w-0 rounded-xl border p-5 phone:p-3 ${tone}`} data-testid={`kpi-${title}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-gray-500">{title}</span>
        {children}
      </div>
      <div className="mt-2 text-2xl phone:text-xl font-semibold text-gray-900">{value}</div>
      {subtitle && <div className="mt-1 text-xs text-gray-400">{subtitle}</div>}
    </div>
  );
}

export default function KpiCards({ current, prior, loading, showComparison }) {
  if (loading) {
    return <div className="bg-white rounded-xl border border-gray-200 p-5 text-sm text-gray-400">Loading KPIs…</div>;
  }
  const cur = aggregateKpis(current.bills, current.items);
  const pri = aggregateKpis(prior.bills, prior.items);
  const hasPrior = showComparison && pri.billsCount > 0;
  const chg = (c, p) => (hasPrior ? pctChange(c, p) : null);
  // With the comparison off there is no change to show, so no badge and no "vs prior FY".
  const vsPrior = showComparison ? "vs prior FY" : null;
  const badge = (c, p, inverse) => (showComparison ? <Badge change={chg(c, p)} inverse={inverse} /> : null);

  return (
    <div className="grid grid-cols-6 gap-3 phone:grid-cols-2">
      <Card title="Revenue" value={formatINR(cur.revenue)} subtitle={vsPrior}>
        {badge(cur.revenue, pri.revenue)}
      </Card>
      <Card
        title="Gross Margin %"
        value={`${cur.grossMargin.toFixed(1)}%`}
        subtitle="target 50–65%"
        tone={cur.billsCount ? marginTone(cur.grossMargin) : undefined}
      />
      <Card title="Bills" value={cur.billsCount.toLocaleString("en-IN")} subtitle={vsPrior}>
        {badge(cur.billsCount, pri.billsCount)}
      </Card>
      <Card title="Avg Order Value" value={formatINR(cur.aov)} subtitle="revenue / bills" />
      <Card
        title="Discount Given"
        value={formatINR(cur.discountGiven)}
        subtitle={`${cur.discountPctOfGross.toFixed(1)}% of gross`}
      >
        {badge(cur.discountGiven, pri.discountGiven, true)}
      </Card>
      <Card title="Profit" value={formatINR(cur.profit)} subtitle={vsPrior}>
        {badge(cur.profit, pri.profit)}
      </Card>
    </div>
  );
}
