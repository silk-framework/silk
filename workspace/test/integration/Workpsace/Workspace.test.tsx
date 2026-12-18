import React from "react";
import "@testing-library/jest-dom";
import qs from "qs";
import { createMemoryHistory } from "history";
import mockAxios from "../../__mocks__/axios";
import { byTestId, findAllDOMElements, mockedAxiosResponse, renderWrapper, workspacePath } from "../TestHelper";
import { Workspace } from "../../../src/app/views/pages/Workspace/Workspace";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { GlobalTableContext } from "../../../src/app/GlobalContextsWrapper";
import { defaultGlobalTableSettings } from "../../../src/app/hooks/useStoreGlobalTableSettings";

jest.mock("../../../src/app/views/shared/modals/ItemDeleteModal", () => {
    const react = jest.requireActual("react");
    return {
        ItemDeleteModal: ({ onConfirmed }: { onConfirmed: () => void }) =>
            react.createElement("button", { "data-test-id": "confirm-delete", onClick: onConfirmed }, "Deleted"),
    };
});

describe("Search Items", () => {
    let hostPath = process.env.HOST;
    let history = null;
    const resultData = {
        description: "123123",
        id: "ID-",
        itemLinks: [
            {
                label: "Project details page",
                path: "/workbench/projects/eb233297-9d72-4b82-b77c-b2d1ee193c29_NewProject",
            },
        ],
        label: "New Project",
        type: "project",
    };

    const mockItemTypesRequest = () => {
        mockAxios.mockResponseFor(
            {
                url: hostPath + "/api/workspace/searchConfig/types",
            },
            mockedAxiosResponse({
                data: {
                    label: "Datatypes",
                    values: [{ id: "dataset", label: "dataset" }],
                },
            }),
        );
    };

    const mockSearchItemsRequest = () => {
        let arr = [];
        for (let i = 0; i < 20; i++) {
            arr.push({
                ...resultData,
                id: resultData.id + i,
            });
        }

        mockAxios.mockResponseFor(
            {
                url: hostPath + "/api/workspace/searchItems",
            },
            mockedAxiosResponse({
                data: {
                    facets: [
                        {
                            id: "facetId",
                            label: "FACET_LABEL",
                            type: "keyword",
                            values: [
                                { id: "test1", label: "test1" },
                                { id: "test2", label: "test2" },
                            ],
                        },
                    ],
                    results: arr,
                    sortByProperties: [
                        {
                            id: "label",
                            label: "Label",
                        },
                    ],
                    total: 20,
                },
            }),
        );
    };

    const getWrapper = (searchParams?: Object) => {
        history = createMemoryHistory();
        const rootPath = workspacePath("");
        history.push(rootPath);
        if (searchParams) {
            const qsStr = qs.stringify(searchParams, { arrayFormat: "comma" });
            history.push(`${rootPath}?${qsStr}`);
        }
        return renderWrapper(<Workspace />, history);
    };

    afterEach(() => {
        mockAxios.reset();
    });

    it("should filter items, by given criteria from URL search params", async () => {
        const filteredQueryParams = {
            textQuery: "some text",
            itemType: "dataset",
            page: 2,
            f_ids: ["facetId1", "facetId2"],
            f_keys: ["facet1Key1|facet1Key2", "facet2Key"],
            types: ["keyword", "keyword"],
        };

        getWrapper(filteredQueryParams);

        const reqInfo = mockAxios.getReqMatching({
            url: hostPath + "/api/workspace/searchItems",
        });
        expect(reqInfo.data).toEqual({
            textQuery: "some text",
            itemType: "dataset",
            limit: 10,
            offset: 10,
            sortOrder: "ASC",
            facets: [
                { facetId: "facetId1", type: "keyword", keywordIds: ["facet1Key1", "facet1Key2"] },
                { facetId: "facetId2", type: "keyword", keywordIds: ["facet2Key"] },
            ],
        });
    });

    it("should open the changes page of a project from its menu", async () => {
        const wrapper = getWrapper();
        mockItemTypesRequest();
        mockSearchItemsRequest();
        await waitFor(() => {
            expect(findAllDOMElements(wrapper, byTestId("search-item-context-menu")).length).toBeGreaterThan(0);
        });
        fireEvent.click(findAllDOMElements(wrapper, byTestId("search-item-context-menu"))[0]);
        await waitFor(() => {
            expect(document.body.querySelector(byTestId("search-item-changes-btn"))).toBeInTheDocument();
        });
        fireEvent.click(document.body.querySelector(byTestId("search-item-changes-btn")) as Element);
        expect(history.location.pathname).toBe(workspacePath("/projects/ID-0/changes"));
    });

    it("cancels its item search when the page is left", () => {
        const wrapper = getWrapper();
        const signal: AbortSignal | undefined = mockAxios.getReqMatching({
            url: hostPath + "/api/workspace/searchItems",
        }).config.signal;
        expect(signal?.aborted).toBe(false);

        wrapper.unmount();

        expect(signal?.aborted).toBe(true);
    });

    it("reloads the list after a delete with the list's page size and sorting", async () => {
        history = createMemoryHistory();
        history.push(workspacePath(""));
        const settings = {
            ...defaultGlobalTableSettings,
            workbench: { pageSize: 25, sortBy: "label", sortOrder: "DESC" as const },
        };
        const wrapper = renderWrapper(
            <GlobalTableContext.Provider value={{ globalTableSettings: settings, updateGlobalTableSettings: () => {} }}>
                <Workspace />
            </GlobalTableContext.Provider>,
            history,
        );
        mockItemTypesRequest();
        mockSearchItemsRequest();
        await waitFor(() => {
            expect(findAllDOMElements(wrapper, byTestId("search-item-context-menu")).length).toBeGreaterThan(0);
        });
        mockAxios.reset();

        fireEvent.click(findAllDOMElements(wrapper, byTestId("search-item-context-menu"))[0]);
        await waitFor(() => {
            expect(document.body.querySelector(byTestId("search-item-delete-btn"))).toBeInTheDocument();
        });
        fireEvent.click(document.body.querySelector(byTestId("search-item-delete-btn")) as Element);
        fireEvent.click(document.body.querySelector(byTestId("confirm-delete")) as Element);

        const reload = mockAxios.getReqMatching({ url: hostPath + "/api/workspace/searchItems" });
        expect(reload.data).toMatchObject({ limit: 25, sortBy: "label", sortOrder: "DESC" });
    });

    it("should item types requested", () => {
        getWrapper();

        const reqInfo = mockAxios.getReqMatching({
            url: hostPath + "/api/workspace/searchConfig/types",
        });
        expect(reqInfo).toBeTruthy();
    });

    it("should facets presented correctly", async () => {
        const filteredQueryParams = {
            itemType: "dataset",
        };

        const wrapper = getWrapper(filteredQueryParams);

        mockItemTypesRequest();

        mockSearchItemsRequest();

        await waitFor(() => {
            const elements = findAllDOMElements(wrapper, byTestId(`facet-items`));
            expect(elements).toHaveLength(2);
        });
    });
});
