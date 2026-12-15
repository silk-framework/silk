import React from "react";
import { Location, matchRoutes, Outlet, RouteObject, useNavigation, useRouteError } from "react-router";
import { ApplicationContainer, ApplicationContent } from "@eccenca/gui-elements";
import { useTranslation } from "react-i18next";
import Loading from "./views/shared/Loading";
import { AppLayout } from "./views/layout/AppLayout/AppLayout";
import { IRouteProps } from "./appRoutes";
import { SERVE_PATH } from "./constants/path";
import ErrorBoundary from "./ErrorBoundary";
import { UnsavedChangesProvider } from "./UnsavedChanges";
import { matchableRoutes } from "./utils/routerUtils";

/** Pages switch between their tabs with the optional tab parameter. */
function pageIdentity(pages: { path: string }[], pathname: string): string {
    const match = matchRoutes(pages, pathname)?.[0];
    if (!match) {
        return pathname;
    }
    const { tab, ...pageParams } = match.params;
    return JSON.stringify([match.route.path, pageParams]);
}

const PAGE_LOADING_DELAY_MS = 300;

function PageLoading({ delay }: { delay?: number }) {
    const [t] = useTranslation();
    return <Loading posGlobal delay={delay} description={t("common.app.loading")} />;
}

function WorkbenchRoot({ pages }: { pages: { path: string }[] }) {
    const navigation = useNavigation();
    const isSamePage = React.useCallback(
        (current: Location, next: Location) =>
            pageIdentity(pages, current.pathname) === pageIdentity(pages, next.pathname),
        [pages],
    );
    return (
        <UnsavedChangesProvider isSamePage={isSamePage}>
            <Outlet />
            {navigation.state !== "idle" && <PageLoading delay={PAGE_LOADING_DELAY_MS} />}
        </UnsavedChangesProvider>
    );
}

function ReportRouteError(): never {
    throw useRouteError();
}

export function workbenchRoutes(routes: IRouteProps[]): RouteObject[] {
    const layoutRoutes: RouteObject[] = [];
    const standaloneRoutes: RouteObject[] = [];
    const pages = matchableRoutes(routes);
    for (const { path, loadPage, componentOnly } of routes) {
        const lazy = async () => {
            const { default: Page } = await loadPage();
            const element = componentOnly ? (
                <ApplicationContainer key={path} monitorDropzonesFor={["application/reactflow", "Files"]}>
                    <ApplicationContent>
                        <Page />
                    </ApplicationContent>
                </ApplicationContainer>
            ) : (
                // React Router reuses an element of the same type across routes; each route starts a fresh page.
                <Page key={path} />
            );
            return { element };
        };
        const route: RouteObject = path === "/" ? { index: true, lazy } : { path: path.replace(/^\//, ""), lazy };
        (componentOnly ? standaloneRoutes : layoutRoutes).push(route);
    }

    return [
        {
            path: SERVE_PATH,
            element: <WorkbenchRoot pages={pages} />,
            hydrateFallbackElement: <PageLoading />,
            errorElement: (
                <ErrorBoundary>
                    <ReportRouteError />
                </ErrorBoundary>
            ),
            children: [
                {
                    element: (
                        <AppLayout>
                            <Outlet />
                        </AppLayout>
                    ),
                    children: layoutRoutes,
                },
                ...standaloneRoutes,
            ],
        },
    ];
}
