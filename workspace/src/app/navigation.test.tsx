import React, { Suspense, useEffect, useLayoutEffect } from "react";
import { act, render, screen } from "@testing-library/react";
import { createMemoryRouter, InitialEntry, Outlet, useLocation } from "react-router";
import { RouterProvider } from "react-router-dom";
import { routerOp } from "@ducks/router";
import { routerNavigation } from "@ducks/router/navigation";
import configureStore from "./store/configureStore";
import { useCurrentProjectTask } from "./hooks/useCurrentProjectTask";

const taskPath = "/workbench/projects/first/task/example/report";
const projectPath = "/workbench/projects/second";

const storeWithRouter = (initialEntry: InitialEntry) => {
    const router = createMemoryRouter([{ path: "*", element: null }], { initialEntries: [initialEntry] });
    return { router, store: configureStore({}, routerNavigation(router)) };
};

describe("router operations", () => {
    it("navigates with page labels and updates labels without losing query, hash or other state", async () => {
        const { router, store } = storeWithRouter({
            pathname: taskPath,
            search: "?context=chat",
            hash: "#details",
            state: { panel: "editor", pageLabels: { projectLabel: "First project", taskLabel: "Old name" } },
        });

        await act(async () => {
            store.dispatch(routerOp.updateLocationState(taskPath, "first", { label: "New name" }, "example"));
        });
        expect(router.state.location).toMatchObject({
            pathname: taskPath,
            search: "?context=chat",
            hash: "#details",
            state: { panel: "editor", pageLabels: { projectLabel: "First project", taskLabel: "New name" } },
        });
        expect(router.state.historyAction).toBe("REPLACE");

        await act(async () => {
            await store.dispatch(routerOp.goToPage("projects/second", { projectLabel: "Second project" }));
        });
        expect(router.state.location.pathname).toBe(projectPath);
        expect(router.state.location.state).toEqual({ pageLabels: { projectLabel: "Second project" } });
        expect(router.state.historyAction).toBe("PUSH");
    });

    it("ignores label updates that no longer belong to the current page", async () => {
        const { router, store } = storeWithRouter({
            pathname: projectPath,
            state: { pageLabels: { projectLabel: "Second project" } },
        });

        await act(async () => {
            store.dispatch(routerOp.updateLocationState(projectPath, "second", { label: "Other task" }, "other"));
            store.dispatch(routerOp.updateLocationState(taskPath, "first", { label: "Late update" }, "example"));
        });

        expect(router.state.location.pathname).toBe(projectPath);
        expect(router.state.location.state).toEqual({ pageLabels: { projectLabel: "Second project" } });
    });
});

describe("rendered route context", () => {
    it("shows every rendered consumer the same route, also while a lazy destination is loading", async () => {
        let resolveDestination: (page: { default: React.ComponentType }) => void = () => {};
        const LazyDestination = React.lazy(
            () => new Promise<{ default: React.ComponentType }>((resolve) => (resolveDestination = resolve)),
        );
        const committed: [string | null, string | null][] = [];
        const pageEffects: [string, string | undefined][] = [];

        const Header = () => <div data-testid="header">{useCurrentProjectTask().projectId}</div>;
        const Page = () => {
            const { pathname } = useLocation();
            const { projectId } = useCurrentProjectTask();
            useEffect(() => {
                pageEffects.push([pathname, projectId]);
            }, [pathname, projectId]);
            return <div data-testid="page">{projectId}</div>;
        };
        const CommitProbe = () => {
            const location = useLocation();
            useLayoutEffect(() => {
                committed.push([
                    screen.queryByTestId("header")?.textContent ?? null,
                    screen.queryByTestId("page")?.textContent ?? null,
                ]);
            }, [location]);
            return null;
        };
        const Root = () => (
            <>
                <Header />
                <Suspense fallback={<div>Loading</div>}>
                    <Outlet />
                </Suspense>
                <CommitProbe />
            </>
        );

        const router = createMemoryRouter(
            [
                {
                    path: "/workbench",
                    element: <Root />,
                    children: [
                        { path: "projects/:projectId", element: <Page /> },
                        { path: "projects/:projectId/activities", element: <LazyDestination /> },
                    ],
                },
            ],
            { initialEntries: ["/workbench/projects/first"] },
        );
        render(<RouterProvider router={router} />);

        await act(async () => {
            void router.navigate("/workbench/projects/second/activities");
        });
        expect(screen.getByTestId("header")).toHaveTextContent("first");
        expect(screen.getByTestId("page")).toHaveTextContent("first");

        await act(async () => resolveDestination({ default: Page }));
        expect(screen.getByTestId("header")).toHaveTextContent("second");
        expect(screen.getByTestId("page")).toHaveTextContent("second");

        expect(committed).toEqual([
            ["first", "first"],
            ["second", "second"],
        ]);
        expect(pageEffects).toEqual([
            ["/workbench/projects/first", "first"],
            ["/workbench/projects/second/activities", "second"],
        ]);
    });
});
