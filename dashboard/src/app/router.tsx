import { lazy, Suspense } from "react";
import { createBrowserRouter } from "react-router-dom";
import { AppShell } from "@/components/layout/AppShell";
import { SkeletonCard } from "@/components/common/States";

const OverviewPage = lazy(() => import("@/features/dashboard/OverviewPage").then((m) => ({ default: m.OverviewPage })));
const ProjectsPage = lazy(() => import("@/features/projects/ProjectsPage").then((m) => ({ default: m.ProjectsPage })));
const ProjectDetailPage = lazy(() =>
  import("@/features/projects/ProjectDetailPage").then((m) => ({ default: m.ProjectDetailPage }))
);
const NewCrawlPage = lazy(() =>
  import("@/features/crawl-configuration/NewCrawlPage").then((m) => ({ default: m.NewCrawlPage }))
);
const CrawlHistoryPage = lazy(() =>
  import("@/features/crawl-monitor/CrawlHistoryPage").then((m) => ({ default: m.CrawlHistoryPage }))
);
const LiveMonitorPage = lazy(() =>
  import("@/features/crawl-monitor/LiveMonitorPage").then((m) => ({ default: m.LiveMonitorPage }))
);
const EvidenceExplorerPage = lazy(() =>
  import("@/features/evidence/EvidenceExplorerPage").then((m) => ({ default: m.EvidenceExplorerPage }))
);
const FindingsPage = lazy(() => import("@/features/findings/FindingsPage").then((m) => ({ default: m.FindingsPage })));
const NetworkInspectorPage = lazy(() =>
  import("@/features/network/NetworkInspectorPage").then((m) => ({ default: m.NetworkInspectorPage }))
);
const ReportsPage = lazy(() => import("@/features/reports/ReportsPage").then((m) => ({ default: m.ReportsPage })));
const BaselinesPage = lazy(() => import("@/features/baselines/BaselinesPage").then((m) => ({ default: m.BaselinesPage })));
const WorkersPage = lazy(() => import("@/features/workers/WorkersPage").then((m) => ({ default: m.WorkersPage })));
const SettingsPage = lazy(() => import("@/features/settings/SettingsPage").then((m) => ({ default: m.SettingsPage })));
const ComponentCatalogPage = lazy(() =>
  import("@/features/dev/ComponentCatalogPage").then((m) => ({ default: m.ComponentCatalogPage }))
);

function withSuspense(node: React.ReactNode) {
  return <Suspense fallback={<SkeletonCard lines={5} />}>{node}</Suspense>;
}

export const router = createBrowserRouter([
  {
    path: "/",
    element: <AppShell />,
    children: [
      { index: true, element: withSuspense(<OverviewPage />) },
      { path: "projects", element: withSuspense(<ProjectsPage />) },
      { path: "projects/:projectId", element: withSuspense(<ProjectDetailPage />) },
      { path: "crawls", element: withSuspense(<CrawlHistoryPage />) },
      { path: "crawls/new", element: withSuspense(<NewCrawlPage />) },
      { path: "crawls/:sessionId", element: withSuspense(<LiveMonitorPage />) },
      { path: "evidence", element: withSuspense(<EvidenceExplorerPage />) },
      { path: "findings", element: withSuspense(<FindingsPage />) },
      { path: "network", element: withSuspense(<NetworkInspectorPage />) },
      { path: "reports", element: withSuspense(<ReportsPage />) },
      { path: "baselines", element: withSuspense(<BaselinesPage />) },
      { path: "workers", element: withSuspense(<WorkersPage />) },
      { path: "settings", element: withSuspense(<SettingsPage />) },
      ...(!import.meta.env.PROD
        ? [{ path: "dev/components", element: withSuspense(<ComponentCatalogPage />) }]
        : []),
    ],
  },
]);
