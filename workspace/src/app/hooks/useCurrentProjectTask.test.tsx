import React from "react";
import { renderHook } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { useCurrentProjectTask } from "./useCurrentProjectTask";

const currentProjectTaskAt = (path: string) =>
    renderHook(() => useCurrentProjectTask(), {
        wrapper: ({ children }) => <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>,
    }).result.current;

it.each([
    ["/workbench/projects/first/transform/mapping/editor", { projectId: "first", taskId: "mapping" }],
    ["/workbench/projects/first/activities", { projectId: "first" }],
    ["/workbench/activities", {}],
    ["/workbench/unknown/page", {}],
    ["/elsewhere", {}],
])("reads the project and task of %s", (path, expected) => {
    expect(currentProjectTaskAt(path)).toEqual(expected);
});
