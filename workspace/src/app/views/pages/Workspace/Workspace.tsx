import React, { useEffect } from "react";

import { useDispatch, useSelector } from "react-redux";
import { workspaceOp, workspaceSel } from "@ducks/workspace";
import WorkspaceSearch from "./WorkspaceSearch";
import { Grid, GridColumn, GridRow } from "@eccenca/gui-elements";
import { EmptyWorkspace } from "./EmptyWorkspace/EmptyWorkspace";
import { commonOp } from "@ducks/common";
import { useLocation } from "react-router";
import useErrorHandler from "../../../hooks/useErrorHandler";
import { previewSlice } from "@ducks/workspace/previewSlice";
import { AppDispatch } from "store/configureStore";
import { GlobalTableContext } from "../../../GlobalContextsWrapper";

export function Workspace() {
    const dispatch = useDispatch<AppDispatch>();
    const { registerError } = useErrorHandler();

    const error = useSelector(workspaceSel.errorSelector);
    const isEmptyWorkspace = useSelector(workspaceSel.isEmptyPageSelector);
    const { pathname, search: qs } = useLocation();
    const { clearSearchResults } = previewSlice.actions;
    const { globalTableSettings } = React.useContext(GlobalTableContext);
    const pagination = useSelector(workspaceSel.paginationSelector);

    useEffect(() => {
        if (error.detail) {
            registerError("workspace-page-error", "An error has occurred during loading the page.", error);
        }
    }, [error.detail]);

    /**
     * Get available Datatypes
     */
    useEffect(() => {
        dispatch(commonOp.fetchAvailableDTypesAsync());
    }, [dispatch]);

    const tableSettings = globalTableSettings["workbench"];

    useEffect(() => {
        // Reset the filters, due to redirecting
        dispatch(workspaceOp.resetFilters());
    }, [pathname]);

    useEffect(() => {
        const listRequest = new AbortController();
        // Setup the filters from query string
        dispatch(workspaceOp.setupFiltersFromQs(qs));
        // Fetch the list of projects
        dispatch(workspaceOp.fetchListAsync({ table: "workbench", tableSettings, signal: listRequest.signal }));
        return () => {
            listRequest.abort();
            dispatch(clearSearchResults());
        };
    }, [qs, tableSettings.pageSize, tableSettings.sortBy, tableSettings.sortOrder]);

    return !isEmptyWorkspace ? (
        <WorkspaceSearch />
    ) : (
        <Grid>
            <GridRow fullHeight>
                <GridColumn verticalAlign={"center"}>
                    <EmptyWorkspace />
                </GridColumn>
            </GridRow>
        </Grid>
    );
}
