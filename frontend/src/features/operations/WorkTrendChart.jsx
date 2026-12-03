import { lazy, Suspense } from 'react';

const ApexChart = lazy(() => import('react-apexcharts'));

export default function WorkTrendChart({ points }) {
  if (!points?.length) return null;
  const options = {
    chart: {
      toolbar: { show: false },
      zoom: { enabled: false },
      fontFamily: 'Geist, sans-serif',
    },
    colors: ['#94A3B8', '#0D9488'],
    dataLabels: { enabled: false },
    stroke: { curve: 'smooth', width: 2 },
    grid: { borderColor: '#E2E8F0', strokeDashArray: 4 },
    xaxis: {
      categories: points.map(({ date }) => date),
      labels: { rotate: -45, hideOverlappingLabels: true },
    },
    yaxis: { min: 0, labels: { formatter: (value) => Math.round(value) } },
    legend: { position: 'bottom' },
    tooltip: { shared: true },
  };
  return (
    <div
      className="min-h-48"
      aria-label="Delivered against expected work trend"
    >
      <Suspense
        fallback={
          <div
            className="h-48 animate-pulse rounded-lg bg-slate-100"
            role="status"
          >
            Loading chart…
          </div>
        }
      >
        <ApexChart
          type="line"
          height={190}
          options={options}
          series={[
            { name: 'Expected', data: points.map(({ expected }) => expected) },
            {
              name: 'Delivered',
              data: points.map(({ delivered }) => delivered),
            },
          ]}
        />
      </Suspense>
    </div>
  );
}
