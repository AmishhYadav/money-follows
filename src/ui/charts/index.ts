// Charts for Money Follows. They take plain arrays and colour names and draw SVG by hand (d3 for
// the maths only); nothing here reads the ledger. Wrap a chart in `ChartFrame` for its readout,
// screen-reader summary and "Show as table".

export { Bars, type BarSeries, type BarSlot } from './Bars';
export { StackedBars, type StackSegment, type StackSlot } from './StackedBars';
export { LineArea, type LinePoint, type LineSeries, type Rule } from './LineArea';
export { Donut, type DonutSlice } from './Donut';
export { Heatmap, type HeatDay } from './Heatmap';
export { Sankey, type FlowLinkDatum, type FlowNodeDatum } from './Sankey';
export { Sparkline } from './Sparkline';
export { SplitBar, type SplitPart } from './SplitBar';
export { Scrub } from './Scrub';
export { ChartFrame } from './ChartFrame';
export { ChartTable } from './ChartTable';
export { ChartLegend } from './ChartLegend';
export { TimeChart, type TimePoint } from './TimeChart';
export { BalanceChart } from './BalanceChart';
export { NetWorthChart } from './NetWorthChart';
export { tableFrom, type Column, type TableModel } from './table';
export { TINT_STEPS, fillColor, type Fill } from './geometry';
