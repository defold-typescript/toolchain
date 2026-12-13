import { articleRouteConfig, guideRouteConfig } from "../guide-routes";

// The guide-routes test runs this with its cwd set, because `GUIDE_DIR` comes from the working directory.
console.log(JSON.stringify({ guide: guideRouteConfig(), article: articleRouteConfig() }));
