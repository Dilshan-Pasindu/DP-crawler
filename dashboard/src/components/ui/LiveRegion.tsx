import { createContext, useContext, useState, useCallback, ReactNode } from "react";

interface LiveRegionContextValue {
  announce: (message: string, politeness?: "polite" | "assertive") => void;
  clear: () => void;
  announceCrawlStarted: (projectName: string) => void;
  announceCrawlCompleted: (projectName: string, findingsCount: number) => void;
  announceCrawlFailed: (projectName: string, reason: string) => void;
  announceFindingDetected: (severity: string, title: string) => void;
  announceConnectionLost: () => void;
  announceConnectionRestored: () => void;
}

const LiveRegionContext = createContext<LiveRegionContextValue | null>(null);

export function LiveRegionProvider({ children }: { children: ReactNode }) {
  const [announcements, setAnnouncements] = useState<Array<{ id: number; message: string; politeness: "polite" | "assertive" }>>([]);

  const announce = useCallback((message: string, politeness: "polite" | "assertive" = "polite") => {
    const id = Date.now();
    setAnnouncements((prev) => [...prev, { id, message, politeness }]);
    // Auto-clear after announcement is read
    setTimeout(() => {
      setAnnouncements((prev) => prev.filter((a) => a.id !== id));
    }, 1000);
  }, []);

  const clear = useCallback(() => {
    setAnnouncements([]);
  }, []);

  const announceCrawlStarted = useCallback((projectName: string) => {
    announce(`Crawl started for ${projectName}`, "polite");
  }, [announce]);

  const announceCrawlCompleted = useCallback((projectName: string, findingsCount: number) => {
    if (findingsCount > 0) {
      announce(`Crawl completed for ${projectName}. ${findingsCount} findings detected.`, "assertive");
    } else {
      announce(`Crawl completed for ${projectName}. No findings detected.`, "polite");
    }
  }, [announce]);

  const announceCrawlFailed = useCallback((projectName: string, reason: string) => {
    announce(`Crawl failed for ${projectName}. ${reason}`, "assertive");
  }, [announce]);

  const announceFindingDetected = useCallback((severity: string, title: string) => {
    announce(`${severity} finding detected: ${title}`, severity === "CRITICAL" || severity === "HIGH" ? "assertive" : "polite");
  }, [announce]);

  const announceConnectionLost = useCallback(() => {
    announce("Connection to crawl engine lost. Reconnecting...", "assertive");
  }, [announce]);

  const announceConnectionRestored = useCallback(() => {
    announce("Connection restored", "polite");
  }, [announce]);

  return (
    <LiveRegionContext.Provider
      value={{
        announce,
        clear,
        announceCrawlStarted,
        announceCrawlCompleted,
        announceCrawlFailed,
        announceFindingDetected,
        announceConnectionLost,
        announceConnectionRestored,
      }}
    >
      {children}
      <div aria-live="polite" aria-atomic="true" className="sr-only" role="status">
        {announcements
          .filter((a) => a.politeness === "polite")
          .map((a) => (
            <div key={a.id}>{a.message}</div>
          ))}
      </div>
      <div aria-live="assertive" aria-atomic="true" className="sr-only" role="alert">
        {announcements
          .filter((a) => a.politeness === "assertive")
          .map((a) => (
            <div key={a.id}>{a.message}</div>
          ))}
      </div>
    </LiveRegionContext.Provider>
  );
}

export function useLiveRegion() {
  const context = useContext(LiveRegionContext);
  if (!context) {
    throw new Error("useLiveRegion must be used within a LiveRegionProvider");
  }
  return context;
}

// Convenience hook for crawl events
export function useCrawlAnnouncer() {
  const { announce } = useLiveRegion();

  const announceCrawlStarted = useCallback((projectName: string) => {
    announce(`Crawl started for ${projectName}`, "polite");
  }, [announce]);

  const announceCrawlCompleted = useCallback((projectName: string, findingsCount: number) => {
    if (findingsCount > 0) {
      announce(`Crawl completed for ${projectName}. ${findingsCount} findings detected.`, "assertive");
    } else {
      announce(`Crawl completed for ${projectName}. No findings detected.`, "polite");
    }
  }, [announce]);

  const announceCrawlFailed = useCallback((projectName: string, reason: string) => {
    announce(`Crawl failed for ${projectName}. ${reason}`, "assertive");
  }, [announce]);

  const announceFindingDetected = useCallback((severity: string, title: string) => {
    announce(`${severity} finding detected: ${title}`, severity === "CRITICAL" || severity === "HIGH" ? "assertive" : "polite");
  }, [announce]);

  const announceConnectionLost = useCallback(() => {
    announce("Connection to crawl engine lost. Reconnecting...", "assertive");
  }, [announce]);

  const announceConnectionRestored = useCallback(() => {
    announce("Connection restored", "polite");
  }, [announce]);

  return {
    announceCrawlStarted,
    announceCrawlCompleted,
    announceCrawlFailed,
    announceFindingDetected,
    announceConnectionLost,
    announceConnectionRestored,
  };
}