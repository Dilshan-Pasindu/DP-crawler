import type { ReactNode } from "react";
import { useLocation } from "react-router-dom";

export function PageHeader({ title, description }: { title: ReactNode; description: ReactNode }) {
  const { pathname } = useLocation();
  const section = /evidence|findings|network/.test(pathname) ? "Analysis" : /settings|reports|baselines|workers/.test(pathname) ? "Manage" : "Workspace";
  return <div className="page-header">
    <div className="page-eyebrow"><span>DP Crawler</span><span aria-hidden="true">/</span><span>{section}</span></div>
    <h1>{title}</h1><p>{description}</p>
  </div>;
}
