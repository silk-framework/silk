import React, { Suspense } from "react";
import { Outlet, RouteObject, useRouteError } from "react-router";
import { ApplicationContainer, ApplicationContent } from "@eccenca/gui-elements";
import { useTranslation } from "react-i18next";
import Loading from "./views/shared/Loading";
import { AppLayout } from "./views/layout/AppLayout/AppLayout";
import { IRouteProps } from "./appRoutes";
import { SERVE_PATH } from "./constants/path";
import ErrorBoundary from "./ErrorBoundary";
import { UnsavedChangesProvider } from "./UnsavedChanges";

function WorkbenchRoot() {
    const [t] = useTranslation();
    return (
        <UnsavedChangesProvider>
            <Suspense fallback={<Loading posGlobal description={t("common.app.loading")} />}>
                <Outlet />
            </Suspense>
        </UnsavedChangesProvider>
    );
}

function ReportRouteError(): never {
    throw useRouteError();
}

export function workbenchRoutes(routes: IRouteProps[]): RouteObject[] {
    const layoutRoutes: RouteObject[] = [];
    const standaloneRoutes: RouteObject[] = [];
    for (const { path, component: Component, componentOnly } of routes) {
        const element =
            Component &&
            (componentOnly ? (
                <ApplicationContainer key={path} monitorDropzonesFor={["application/reactflow", "Files"]}>
                    <ApplicationContent>
                        <Component />
                    </ApplicationContent>
                </ApplicationContainer>
            ) : (
                // React Router reuses an element of the same type across routes; each route starts a fresh page.
                <Component key={path} />
            ));
        const route: RouteObject = path === "/" ? { index: true, element } : { path: path.replace(/^\//, ""), element };
        (componentOnly ? standaloneRoutes : layoutRoutes).push(route);
    }

    return [
        {
            path: SERVE_PATH,
            element: <WorkbenchRoot />,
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
