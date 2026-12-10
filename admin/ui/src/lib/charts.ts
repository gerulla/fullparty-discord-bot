import type { ApexOptions } from "apexcharts";
import type {
  AdminLabeledCount as LabeledCount,
  AdminMetricBucket as MetricBucket,
} from "../../../src/shared/contracts.js";
import { capitalize } from "./formatters.js";

const chartColors = ["#734dc7", "#157c8b", "#28744f", "#a06120", "#bb405b", "#576887"];
const muted = "#595a66";

export function createSeries(
  name: string,
  key: keyof Omit<MetricBucket, "label">,
  buckets: MetricBucket[],
) {
  return { data: buckets.map((bucket) => bucket[key]), name };
}

function base(): ApexOptions {
  return {
    chart: {
      background: "transparent",
      fontFamily: "Inter, Segoe UI, system-ui",
      foreColor: muted,
      toolbar: { show: false },
      animations: { enabled: false },
    },
    colors: chartColors,
    dataLabels: { enabled: false },
    grid: { borderColor: "#e5e5ea", strokeDashArray: 3 },
    legend: { labels: { colors: muted }, markers: { size: 4 } },
    theme: { mode: "light" },
    tooltip: { theme: "light" },
  };
}

export function createCartesianOptions(categories: string[], title: string): ApexOptions {
  return {
    ...base(),
    stroke: { curve: "straight", width: 2 },
    ...(title
      ? {
          title: {
            text: title,
            style: { color: "#1d1d25", fontSize: "13px", fontWeight: 650 },
          },
        }
      : {}),
    xaxis: {
      categories,
      axisBorder: { color: "#dedfe6" },
      axisTicks: { color: "#dedfe6" },
    },
    yaxis: { min: 0, decimalsInFloat: 0, forceNiceScale: true },
  };
}

export function createDailyTotalsOptions(
  categories: string[],
  title: string,
): ApexOptions {
  return {
    ...createCartesianOptions(categories, title),
    plotOptions: { bar: { borderRadius: 2, columnWidth: "66%" } },
    stroke: { width: 0 },
    tooltip: { shared: true, intersect: false, theme: "light" },
  };
}

export function createDonutOptions(items: LabeledCount[]): ApexOptions {
  return {
    ...base(),
    labels: items.map((item) => capitalize(item.label)),
    legend: { position: "bottom", labels: { colors: muted } },
    plotOptions: {
      pie: { donut: { labels: { show: true, total: { color: "#1d1d25", show: true } } } },
    },
    stroke: { colors: ["#fff"] },
  };
}

export function createHorizontalBarOptions(items: LabeledCount[]): ApexOptions {
  return {
    ...createCartesianOptions(
      items.map((item) => item.label),
      "",
    ),
    colors: [chartColors[0] ?? "#734dc7"],
    plotOptions: { bar: { borderRadius: 2, horizontal: true } },
    yaxis: { labels: { maxWidth: 220, style: { colors: muted } } },
  };
}
