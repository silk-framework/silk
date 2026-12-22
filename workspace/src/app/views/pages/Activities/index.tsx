import { useTranslation } from "react-i18next";
import React from "react";
import { batch, useDispatch, useSelector } from "react-redux";
import {
    WorkspaceContent,
    WorkspaceMain,
    Section,
    SectionHeader,
    Grid,
    GridRow,
    GridColumn,
    TitleMainsection,
    Divider,
    WorkspaceSide,
    Notification,
    Button,
    IconButton,
} from "@eccenca/gui-elements";
import SearchBar from "../../shared/SearchBar";
import { usePageHeader } from "../../shared/PageHeader/PageHeader";
import NotFound from "../NotFound";
import Filterbar from "../Workspace/Filterbar";
import utils from "./ActivitiesUtils";
import useErrorHandler from "../../../hooks/useErrorHandler";
import { commonOp } from "@ducks/common";
import { workspaceOp, workspaceSel } from "@ducks/workspace";
import ActivityList from "./ActivityList";
import { useLocation, useParams } from "react-router";
import { SERVE_PATH } from "../../../constants/path";
import { ProjectTaskParams } from "views/shared/typings";
import { previewSlice } from "@ducks/workspace/previewSlice";
import { AppDispatch } from "store/configureStore";
import { GlobalTableContext } from "../../../GlobalContextsWrapper";

const Activities = () => {
    const dispatch = useDispatch<AppDispatch>();
    const { registerError } = useErrorHandler();
    const error = useSelector(workspaceSel.errorSelector);
    const { pathname: path, search: qs } = useLocation();
    const { textQuery } = useSelector(workspaceSel.appliedFiltersSelector);
    const pagination = useSelector(workspaceSel.paginationSelector);
    const sorters = useSelector(workspaceSel.sortersSelector);
    const { clearSearchResults } = previewSlice.actions;
    const { globalTableSettings } = React.useContext(GlobalTableContext);

    const [t] = useTranslation();

    // FIXME: Workaround to prevent search with a text query from another page sharing the same Redux state. Needs refactoring.
    const [searchInitialized, setSearchInitialized] = React.useState(false);
    const effectiveSearchQuery = searchInitialized ? textQuery : "";

    React.useEffect(() => {
        setSearchInitialized(true);
    }, []);

    const breadcrumbs = [
        {
            text: t("navigation.side.diBrowse"),
            href: SERVE_PATH,
        },
        {
            text: t("pages.activities.title"),
            current: true,
        },
    ];

    const { pageHeader, updatePageHeader } = usePageHeader({
        alternateDepiction: "application-activities",
        autogeneratePageTitle: true,
        breadcrumbs,
    });

    const { projectId } = useParams<keyof ProjectTaskParams>();

    React.useEffect(() => {
        if (projectId)
            utils.getProjectInfo(projectId).then((res) => {
                updatePageHeader({
                    breadcrumbs: [
                        breadcrumbs[0],
                        {
                            text: res.data.label,
                            href: `${SERVE_PATH}/projects/${projectId}`,
                        },
                        breadcrumbs[1],
                    ],
                    pageTitle: `${breadcrumbs[1].text}: ${res.data.label}`,
                });
            });
    }, [projectId]);

    React.useEffect(() => {
        if (error.detail) {
            registerError("activities-error", "An error has occurred during loading the page.", error);
        }
    }, [error.detail]);

    /**
     * Get available Datatypes
     */
    React.useEffect(() => {
        dispatch(commonOp.fetchAvailableDTypesAsync(projectId as string));
    }, [dispatch, projectId]);

    React.useEffect(() => {
        // Reset the filters, due to redirecting
        dispatch(workspaceOp.resetFilters());
    }, [path]);

    const tableSettings = globalTableSettings["activities"];

    React.useEffect(() => {
        const listRequest = new AbortController();
        if (path.endsWith("activities")) {
            batch(() => {
                // Setup the filters from query string
                dispatch(workspaceOp.setupFiltersFromQs(qs));
                dispatch(
                    workspaceOp.fetchListAsync({
                        projectId,
                        table: "activities",
                        tableSettings,
                        fetcher: utils.searchActivities,
                        signal: listRequest.signal,
                    }),
                );
            });
        }
        return () => {
            listRequest.abort();
            dispatch(clearSearchResults());
        };
    }, [pagination.current, tableSettings.sortBy, tableSettings.sortOrder, tableSettings.pageSize, qs, projectId]);

    /** handle search */
    const handleSearch = (textQuery: string) => {
        dispatch(workspaceOp.applyFiltersOp({ textQuery }));
    };

    return error.status === 404 ? (
        <NotFound />
    ) : (
        <WorkspaceContent>
            {pageHeader}
            <WorkspaceMain>
                <Section>
                    <SectionHeader>
                        <Grid>
                            <GridRow>
                                <GridColumn small verticalAlign="center">
                                    <TitleMainsection>{t("pages.activities.title", "Activities")}</TitleMainsection>
                                </GridColumn>
                                <GridColumn>
                                    <div style={{ display: "flex", alignItems: "center" }}>
                                        <div style={{ width: "100%" }}>
                                            <SearchBar
                                                key={projectId}
                                                focusOnCreation
                                                textQuery={effectiveSearchQuery}
                                                sorters={sorters}
                                                onSearch={handleSearch}
                                                globalTableKey={"activities"}
                                            />
                                        </div>
                                        <IconButton
                                            name="item-reload"
                                            text="Reload activities"
                                            onClick={() => window.location.reload()}
                                        />
                                    </div>
                                </GridColumn>
                            </GridRow>
                        </Grid>
                    </SectionHeader>
                    <Divider addSpacing="medium" />
                    <Grid>
                        <GridRow>
                            <GridColumn small>
                                <Filterbar
                                    extraItemTypeModifiers={[{ id: "global", label: "Global" }]}
                                    projectId={projectId}
                                />
                            </GridColumn>
                            <GridColumn>
                                {error.detail ? (
                                    <Notification
                                        intent="danger"
                                        actions={
                                            <Button
                                                text={t("common.action.retry", "Retry")}
                                                onClick={() => {
                                                    window.location.reload();
                                                }}
                                            />
                                        }
                                    >
                                        <h3>{t("http.error.fetchNotResult", "Error, cannot fetch results.")}</h3>
                                        <p>{error.detail}</p>
                                    </Notification>
                                ) : (
                                    <ActivityList />
                                )}
                            </GridColumn>
                        </GridRow>
                    </Grid>
                </Section>
            </WorkspaceMain>
            <WorkspaceSide></WorkspaceSide>
        </WorkspaceContent>
    );
};

export default Activities;
