import { SERVE_PATH } from "../constants/path";

export const getFullRoutePath = (path: string) => `${SERVE_PATH}${path}`;

/** The route patterns of workbench pages, as `matchRoutes` matches them against full pathnames. */
export const matchableRoutes = (routes: { path: string }[]) =>
    routes.map(({ path }) => ({ path: getFullRoutePath(path === "*" ? "/*" : path) }));

let defaultProjectPagePrefix = "";
export const setDefaultProjectPageSuffix = (suffix: string) => {
    defaultProjectPagePrefix = suffix;
};

// The project path
export const absoluteProjectPath = (projectId: string) =>
    `${SERVE_PATH}/projects/${projectId}${defaultProjectPagePrefix}`;
