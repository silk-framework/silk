import { act, render } from "@testing-library/react";
import { createMemoryHistory } from "history";
import React from "react";
import { Router, useParams } from "react-router-dom";

import RouterOutlet from "./RouterOutlet";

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
        ApplicationContainer: ({ children }: { children: React.ReactNode }) =>
            react.createElement("div", { "data-testid": "application-container" }, children),
        ApplicationContent: ({ children }: { children: React.ReactNode }) => react.createElement("div", null, children),
    };
});

const FirstPage = () => <div>First page</div>;
const SecondPage = () => <div>Second page</div>;
const TaskPage = () => {
    const { projectId, taskId, tab } = useParams<{ projectId: string; taskId: string; tab?: string }>();
    return <div>{`${projectId}/${taskId}/${tab ?? "default"}`}</div>;
};

describe("RouterOutlet", () => {
    it("keeps the application layout mounted when navigating between workspace routes", () => {
        const history = createMemoryHistory({ initialEntries: ["/workbench/first"] });
        const view = render(
            <Router history={history}>
                <RouterOutlet
                    routes={[
                        { component: FirstPage, exact: true, path: "/first" },
                        { component: SecondPage, exact: true, path: "/second" },
                    ]}
                />
            </Router>,
        );
        const initialLayout = view.getByTestId("persistent-app-layout");

        act(() => history.push("/workbench/second"));

        expect(view.getByText("Second page")).toBeInTheDocument();
        expect(view.getByTestId("persistent-app-layout")).toBe(initialLayout);
    });

    it("renders component-only routes outside the application layout", () => {
        const history = createMemoryHistory({ initialEntries: ["/workbench/standalone"] });
        const view = render(
            <Router history={history}>
                <RouterOutlet routes={[{ component: FirstPage, exact: true, path: "/standalone", componentOnly: true }]} />
            </Router>,
        );

        expect(view.getByText("First page")).toBeInTheDocument();
        expect(view.queryByTestId("persistent-app-layout")).not.toBeInTheDocument();
        expect(view.getByTestId("application-container")).toBeInTheDocument();
    });

    it("restores the optional task tab on back and forward navigation and renders the Workbench 404", () => {
        const history = createMemoryHistory({
            initialEntries: ["/workbench/projects/first/task/example", "/workbench/projects/second/task/example/report"],
            initialIndex: 1,
        });
        const view = render(
            <Router history={history}>
                <RouterOutlet
                    routes={[
                        { component: TaskPage, exact: true, path: "/projects/:projectId/task/:taskId/:tab?" },
                        { component: () => <div>Unknown page</div>, path: "*" },
                    ]}
                />
            </Router>,
        );

        expect(view.getByText("second/example/report")).toBeInTheDocument();
        act(() => history.goBack());
        expect(view.getByText("first/example/default")).toBeInTheDocument();
        act(() => history.goForward());
        expect(view.getByText("second/example/report")).toBeInTheDocument();
        act(() => history.push("/workbench/unknown"));
        expect(view.getByText("Unknown page")).toBeInTheDocument();
    });
});
