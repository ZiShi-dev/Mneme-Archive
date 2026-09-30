import { useCallback, useEffect, useState } from "react";
import { listTrackableBackgroundJobs } from "../lib/downloads/backgroundDownloadQueue.js";
import { subscribeBackgroundDownload } from "../lib/downloads/backgroundDownloadRunner.js";
import { indexBackgroundJobs } from "../lib/downloads/downloadChapterView.js";

export function useBackgroundDownloadJobs() {
  const [backgroundJobs, setBackgroundJobs] = useState({});

  const refreshBackgroundJobs = useCallback(async () => {
    const jobs = await listTrackableBackgroundJobs();
    setBackgroundJobs(indexBackgroundJobs(jobs));
  }, []);

  useEffect(() => {
    void refreshBackgroundJobs();
    return subscribeBackgroundDownload(() => {
      void refreshBackgroundJobs();
    });
  }, [refreshBackgroundJobs]);

  return { backgroundJobs, refreshBackgroundJobs };
}
