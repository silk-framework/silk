import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import WorkflowReportManager from "./WorkflowReportManager";

jest.mock("./WorkflowExecutionReport", () => () => null);
jest.mock("react-i18next", () => ({
    withTranslation: () => (Component: React.ComponentType<{ t: (key: string) => string }>) => (props: object) =>
        jest.requireActual<typeof React>("react").createElement(Component, { ...props, t: (key: string) => key }),
}));

const reportTimes = ["2026-01-02T10:00:00Z", "2026-01-01T10:00:00Z"];
const reportTabPath = "/workbench/projects/project/task/workflow/workflow-report";

const diStore = {
    listExecutionReports: jest.fn(() => Promise.resolve(reportTimes.map((time) => ({ time })))),
    retrieveExecutionReport: jest.fn(() =>
        Promise.resolve({ value: { summary: [], warnings: [], task: { id: "workflow" }, taskReports: [] } }),
    ),
};

describe("WorkflowReportManager", () => {
    it("loads the most recent report without changing the location", async () => {
        const router = createMemoryRouter(
            [{ path: "*", element: <WorkflowReportManager project="project" task="workflow" diStore={diStore} /> }],
            { initialEntries: [reportTabPath] },
        );
        const initialLocation = router.state.location;

        render(<RouterProvider router={router} />);

        await waitFor(() => expect(screen.getByRole("combobox")).toHaveValue(reportTimes[0]));
        expect(diStore.retrieveExecutionReport).toHaveBeenCalledWith("project", "workflow", reportTimes[0]);
        expect(router.state.location).toBe(initialLocation);
    });
});
