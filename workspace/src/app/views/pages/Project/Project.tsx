import React, { useEffect, useRef } from "react";
import { useDispatch, useSelector } from "react-redux";
import { useTranslation } from "react-i18next";
import {
    Button,
    Divider,
    Grid,
    GridColumn,
    GridRow,
    Notification,
    Section,
    SectionHeader,
    Spacing,
    TitleMainsection,
    WorkspaceContent,
    WorkspaceMain,
    WorkspaceSide,
} from "@eccenca/gui-elements";
import { workspaceOp, workspaceSel } from "@ducks/workspace";
import { commonOp } from "@ducks/common";
import { useLocation } from "react-router";
import { useCurrentProjectTask } from "../../../hooks/useCurrentProjectTask";
import Metadata from "../../shared/Metadata";
import SearchList from "../../shared/SearchList";
import Loading from "../../shared/Loading";
import { SearchBar } from "../../shared/SearchBar/SearchBar";
import { DATA_TYPES } from "../../../constants";
import { usePageHeader } from "../../shared/PageHeader/PageHeader";
import { ArtefactManagementOptions } from "../../shared/ActionsMenu/ArtefactManagementOptions";
import Filterbar from "../Workspace/Filterbar";
import ConfigurationWidget from "./ProjectNamespacePrefixManagementWidget";
import { ProjectTaskLoadingErrors } from "./WarningWidget/WarningWidget";
import FileWidget from "./FileWidget";
import NotFound from "../NotFound";
import { diErrorMessage } from "@ducks/error/typings";
import ActivityInfoWidget from "./ActivityInfoWidget";
import ChangesWidget from "./ChangesWidget";
import { previewSlice } from "@ducks/workspace/previewSlice";
import VariablesWidget from "../../../views/shared/VariablesWidget/VariablesWidget";
import { useSelectFirstResult } from "../../../hooks/useSelectFirstResult";
import { AppDispatch } from "store/configureStore";
import { GlobalTableContext } from "../../../GlobalContextsWrapper";
import { DeprecatedPluginsWidget } from "./DeprecatedPlugins/DeprecatedPluginsWidget";
import { pluginRegistry, SUPPORTED_PLUGINS } from "../../plugins/PluginRegistry";
import { ProjectAccessControlProps } from "../../plugins/plugin.types";
import useErrorHandler from "../../../hooks/useErrorHandler";
import { ProjectForbiddenNotification } from "../../shared/ProjectForbiddenNotification";
import { SearchContextContributor } from "../../../contexts/SearchContextContributor";

const Project = () => {
    const dispatch = useDispatch<AppDispatch>();

    const { textQuery } = useSelector(workspaceSel.appliedFiltersSelector);
    const currentSearchQuery = useRef<string>("");
    currentSearchQuery.current = textQuery;
    const sorters = useSelector(workspaceSel.sortersSelector);
    const error = useSelector(workspaceSel.errorSelector);
    const data = useSelector(workspaceSel.resultsSelector);
    const { projectId } = useCurrentProjectTask();
    const { pathname, search: qs } = useLocation();
    const { clearSearchResults } = previewSlice.actions;
    const [t] = useTranslation();
    const { clearErrors } = useErrorHandler();
    const accessForbidden = error?.status === 403;

    const projectAccessControl = pluginRegistry.pluginReactComponent<ProjectAccessControlProps>(
        SUPPORTED_PLUGINS.DI_PROJECT_ACL,
    );

    // FIXME: Workaround to prevent search with a text query from another page sharing the same Redux state. Needs refactoring.
    const [searchInitialized, setSearchInitialized] = React.useState(false);
    const effectiveSearchQuery = searchInitialized ? textQuery : "";
    const { onEnter } = useSelectFirstResult();
    const { globalTableSettings } = React.useContext(GlobalTableContext);

    React.useEffect(() => {
        setSearchInitialized(true);
    }, []);

    React.useEffect(() => {
        // Clear all errors from the queue, since they will only repeat what's being displayed in the notification
        if (accessForbidden) {
            clearErrors();
        }
    }, [accessForbidden, clearErrors]);

    /**
     * Get available Datatypes
     */
    useEffect(() => {
        if (projectId) {
            const request = new AbortController();
            dispatch(commonOp.fetchAvailableDTypesAsync(projectId, request.signal));
            return () => request.abort();
        }
    }, [dispatch, projectId]);

    useEffect(() => {
        // Reset the filters, due to redirecting
        dispatch(workspaceOp.resetFilters());
    }, [pathname]);

    const tableSettings = globalTableSettings["workbench"];

    useEffect(() => {
        const listRequest = new AbortController();
        // Setup the filters from query string
        dispatch(workspaceOp.setupFiltersFromQs(qs));

        // Fetch the list of projects
        dispatch(
            workspaceOp.fetchListAsync({ projectId, table: "workbench", tableSettings, signal: listRequest.signal }),
        );
        return () => {
            listRequest.abort();
            dispatch(clearSearchResults());
        };
    }, [qs, projectId, tableSettings.sortBy, tableSettings.sortOrder, tableSettings.pageSize]);

    const handleSearch = (textQuery: string) => {
        dispatch(workspaceOp.applyFiltersOp({ textQuery }));
    };

    const { pageHeader, updateActionsMenu } = usePageHeader({
        type: DATA_TYPES.PROJECT,
        autogenerateBreadcrumbs: true,
        autogeneratePageTitle: true,
    });

    if (accessForbidden) {
        return <ProjectForbiddenNotification detail={error.detail} />;
    } else if (error?.status === 404) {
        return <NotFound />;
    } else if (!projectId) {
        return <Loading posGlobal description={t("pages.project.loading", "Loading project data")} />;
    }
    return (
        <WorkspaceContent className="eccapp-di__project">
            <SearchContextContributor
                enabled={searchInitialized && Boolean(projectId) && !accessForbidden}
                projectId={projectId}
                view="project"
            />
            {pageHeader}
            <ArtefactManagementOptions
                projectId={projectId}
                itemType={DATA_TYPES.PROJECT}
                updateActionsMenu={updateActionsMenu}
            />
            <WorkspaceMain>
                <Section>
                    <Metadata />
                    <Spacing />
                </Section>
                <Section>
                    <SectionHeader>
                        <Grid>
                            <GridRow>
                                <GridColumn small verticalAlign="center">
                                    <TitleMainsection>{t("pages.project.content", "Contents")}</TitleMainsection>
                                </GridColumn>
                                <GridColumn>
                                    <SearchBar
                                        key={projectId}
                                        textQuery={effectiveSearchQuery}
                                        sorters={sorters}
                                        onSearch={handleSearch}
                                        onEnter={onEnter}
                                        disableEnterDuringPendingSearch={true}
                                        globalTableKey={"workbench"}
                                    />
                                </GridColumn>
                            </GridRow>
                        </Grid>
                    </SectionHeader>
                    <Divider addSpacing="medium" />
                    <Grid>
                        <GridRow>
                            <GridColumn small>
                                <Filterbar />
                            </GridColumn>
                            <GridColumn>
                                {!data.length && error.detail ? (
                                    <Notification
                                        intent={error?.status === 503 ? "warning" : "danger"}
                                        actions={
                                            <Button
                                                text={t("common.action.retry", "Retry")}
                                                onClick={() => {
                                                    window.location.reload();
                                                }}
                                            />
                                        }
                                    >
                                        <h3>
                                            {error?.status !== 503
                                                ? t("http.error.fetchNotResult", "Error, cannot fetch results.")
                                                : t("common.messages.temporarilyUnavailableMessage", {
                                                      detailMessage: diErrorMessage(error),
                                                  })}
                                        </h3>
                                        {error?.status !== 503 && <p>{error.detail}</p>}
                                    </Notification>
                                ) : (
                                    <SearchList />
                                )}
                            </GridColumn>
                        </GridRow>
                    </Grid>
                </Section>
            </WorkspaceMain>
            <WorkspaceSide>
                <Section>
                    <ProjectTaskLoadingErrors refreshProjectPage={() => handleSearch(currentSearchQuery.current)} />
                    <ConfigurationWidget />
                    <Spacing />
                    <VariablesWidget projectId={projectId} />
                    {projectAccessControl ? (
                        <>
                            <Spacing key={"spacing"} />
                            <projectAccessControl.Component key={"component"} projectId={projectId} />
                        </>
                    ) : null}
                    <Spacing />
                    <ActivityInfoWidget />
                    <Spacing />
                    <ChangesWidget />
                    <Spacing />
                    <FileWidget />
                    <Spacing />
                    <DeprecatedPluginsWidget projectId={projectId} />
                </Section>
            </WorkspaceSide>
        </WorkspaceContent>
    );
};

export default Project;
