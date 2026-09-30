import { catalogLiveViewCache, invalidateCatalogSnapshots } from "../sources/catalogCache.js";
import { LOCAL_NOVEL_SOURCE_ID, LOCAL_NOVELS_CHANGED } from "../../lib/localNovels/constants.js";

if (typeof window !== "undefined") {
  window.addEventListener(LOCAL_NOVELS_CHANGED, () => {
    catalogLiveViewCache.delete(LOCAL_NOVEL_SOURCE_ID);
    invalidateCatalogSnapshots(LOCAL_NOVEL_SOURCE_ID);
  });
}
