import { act, render } from "@testing-library/react";
import React from "react";
import { createMemoryRouter, RouterProvider, useParams } from "react-router-dom";

import { workbenchRoutes } from "./RouterOutlet";
import { useUnsavedChanges } from "./UnsavedChanges";
import { IRouteProps } from "./appRoutes";

jest.mock("./ErrorBoundary", () => ({ __esModule: true, default: ({ children }) => children }));

jest.mock("./views/layout/AppLayout/AppLayout", () => {
    const react = jest.requireActual("react") as typeof React;
    return {
        AppLayout: ({ children }: { children: React.ReactNode }) =>
            react.createElement("div", { "data-testid": "persistent-app-layout" }, children),
    };
});

jest.mock("./views/shared/Loading", () => () => null);

jest.mock("react-i18next", () => ({
    useTranslation: () => [(key: string, fallback: string) => fallback || key],
}));

jest.mock("@eccenca/gui-elements", () => {
    const react = jest.requireActual("react") as typeof React;
    return {
        ...jest.requireActual("@eccenca/gui-elements"),
        ApplicationContainer: ({ children }: { children: React.ReactNode }) =>
            react.createElement("div", { "data-testid": "application-container" }, children),
        ApplicationContent: ({ children }: { children: React.ReactNode }) => react.createElement("div", null, children),
    };
});

const FirstPage = () => <div>First page</div>;
const SecondPage = () => <div>Second page</div>;
const TaskPage = () => {
    const { projectId, taskId, tab } = useParams<"projectId" | "taskId" | "tab">();
    return <div>{`${projectId}/${taskId}/${tab ?? "default"}`}</div>;
};

function renderRoutes(routes: IRouteProps[], initialEntries: string[]) {
    const router = createMemoryRouter(workbenchRoutes(routes), { initialEntries });
    const view = render(<RouterProvider router={router} />);
    return { ...view, router };
}

describe("Workbench routes", () => {
    it("keeps the application layout mounted when navigating between workspace routes", async () => {
        const view = renderRoutes(
            [
                { component: FirstPage, path: "/first" },
                { component: SecondPage, path: "/second" },
            ],
            ["/workbench/first"],
        );
        const initialLayout = view.getByTestId("persistent-app-layout");

        await act(() => view.router.navigate("/workbench/second"));

        expect(view.getByText("Second page")).toBeInTheDocument();
        expect(view.getByTestId("persistent-app-layout")).toBe(initialLayout);
    });

    it("renders component-only routes outside the application layout", () => {
        const view = renderRoutes(
            [{ component: FirstPage, path: "/standalone", componentOnly: true }],
            ["/workbench/standalone"],
        );
        expect(view.getByText("First page")).toBeInTheDocument();
        expect(view.queryByTestId("persistent-app-layout")).not.toBeInTheDocument();
        expect(view.getByTestId("application-container")).toBeInTheDocument();
    });

    it("mounts a fresh page when another route renders the same component", async () => {
        const mounts: string[] = [];
        const SharedPage = () => {
            const { projectId } = useParams<"projectId">();
            React.useEffect(() => {
                mounts.push(projectId ?? "global");
            }, []);
            return <div>{`Activities ${projectId ?? "global"}`}</div>;
        };
        const view = renderRoutes(
            [
                { component: SharedPage, path: "/projects/:projectId/activities" },
                { component: SharedPage, path: "/activities" },
            ],
            ["/workbench/projects/first/activities"],
        );

        await act(() => view.router.navigate("/workbench/activities"));

        expect(view.getByText("Activities global")).toBeInTheDocument();
        expect(mounts).toEqual(["first", "global"]);
    });

    it("restores the optional task tab on back and forward navigation and renders the Workbench 404", async () => {
        const view = renderRoutes(
            [
                { component: TaskPage, path: "/projects/:projectId/task/:taskId/:tab?" },
                { component: () => <div>Unknown page</div>, path: "*" },
            ],
            ["/workbench/projects/first/task/example", "/workbench/projects/second/task/example/report"],
        );

        expect(view.getByText("second/example/report")).toBeInTheDocument();
        await act(() => view.router.navigate(-1));
        expect(view.getByText("first/example/default")).toBeInTheDocument();
        await act(() => view.router.navigate(1));
        expect(view.getByText("second/example/report")).toBeInTheDocument();
        await act(() => view.router.navigate("/workbench/unknown"));
        expect(view.getByText("Unknown page")).toBeInTheDocument();
    });

    it("protects unsaved changes when the page is left, but not when its tab changes", async () => {
        const ChangedTaskPage = () => {
            useUnsavedChanges(true);
            return <TaskPage />;
        };
        const view = renderRoutes(
            [{ component: ChangedTaskPage, path: "/projects/:projectId/task/:taskId/:tab?" }],
            ["/workbench/projects/first/task/example"],
        );
        const discardConfirmation = () => document.querySelector('[data-test-id="project-tab-prompt-modal"]');

        await act(() => view.router.navigate("/workbench/projects/first/task/example/report"));
        expect(view.getByText("first/example/report")).toBeInTheDocument();
        expect(discardConfirmation()).not.toBeInTheDocument();

        await act(() => view.router.navigate("/workbench/projects/first/task/other"));
        expect(view.getByText("first/example/report")).toBeInTheDocument();
        expect(discardConfirmation()).toBeInTheDocument();
    });
});
