import React, { Fragment, useEffect, useRef, useState } from "react";
import { batch, useDispatch, useSelector } from "react-redux";
import { Control, FieldValues, useForm, useFormState } from "react-hook-form";
import {
    AlertDialog,
    Button,
    Card,
    CardActionsAux,
    HtmlContentBlock,
    Grid,
    GridColumn,
    GridRow,
    ClassNames,
    Highlighter,
    IconButton,
    Notification,
    OverflowText,
    OverviewItem,
    OverviewItemActions,
    OverviewItemDepiction,
    OverviewItemDescription,
    OverviewItemLine,
    OverviewItemList,
    SimpleDialog,
    Spacing,
    highlighterUtils,
    Markdown,
    MenuItem,
    ContextMenu,
    Accordion,
    AccordionItem,
    Depiction,
    Spinner,
} from "@eccenca/gui-elements";
import { commonOp, commonSel } from "@ducks/common";
import { requestArtefactProperties } from "@ducks/common/requests";
import {
    IArtefactModal,
    IPluginDetails,
    IPluginOverview,
    IProjectTaskUpdatePayload,
    RelatedPlugin,
    TaskPreConfiguration,
} from "@ducks/common/typings";
import Loading from "../../Loading";
import { ProjectForm } from "./ArtefactForms/ProjectForm";
import { TaskForm, TaskFormReviewWarning } from "./ArtefactForms/TaskForm";
import { DATA_TYPES } from "../../../../constants";
import ArtefactTypesList from "./ArtefactTypesList";
import { SearchBar } from "../../SearchBar/SearchBar";
import { routerOp } from "@ducks/router";
import { useTranslation } from "react-i18next";
import { DatasetTaskPlugin, TaskType } from "@ducks/shared/typings";
import { ProjectImportModal } from "../ProjectImportModal";
import ItemDepiction from "../../../shared/ItemDepiction";
import ProjectSelection from "./ArtefactForms/ProjectSelection";
import { workspaceSel } from "@ducks/workspace";
import { AccessControlConfig, requestSearchList, ISearchListRequest } from "@ducks/workspace/requests";
import { objectToFlatRecord, uppercaseFirstChar } from "../../../../utils/transformers";
import { performAction, requestProjectMetadata } from "@ducks/shared/requests";
import { requestAutoConfiguredDataset } from "./CreateArtefactModal.requests";
import { diErrorMessage } from "@ducks/error/typings";
import useHotKey from "../../HotKeyHandler/HotKeyHandler";
import { CreateArtefactModalContext } from "./CreateArtefactModalContext";
import { PluginDocumentationModal } from "../PluginDocumentationModal";
import { PluginDocumentation as ArtefactDocumentation, RelatedPluginDocumentation } from "../PluginDocumentation";
import { PARAMETER_DOC_PREFIX } from "./ArtefactForms/TaskForm";
import { AppDispatch } from "store/configureStore";
import { useForegroundViewContext } from "../../../../contexts/ApplicationContextRegistry";
import { useCurrentProjectTask } from "../../../../hooks/useCurrentProjectTask";

const projectChangePreservedFields = new Set(["label", "description"]);
const relatedPluginSwitchPreservedFields = new Set(["label", "description", "tags"]);

export interface ProjectIdAndLabel {
    id: string;
    label: string;
}

export interface InfoMessage {
    message: string;
    removeAfterSeconds?: number;
}

interface SubmitArtefactActionProps {
    control: Control<FieldValues>;
    isOpen: boolean;
    loading: boolean;
    label: string;
    onSubmit: (event: React.MouseEvent<HTMLElement> | KeyboardEvent) => Promise<void>;
}

function SubmitArtefactAction({ control, isOpen, loading, label, onSubmit }: SubmitArtefactActionProps) {
    const { errors } = useFormState({ control });
    const hasErrors = Object.keys(errors).length > 0;
    useHotKey({ hotkey: "enter", handler: onSubmit, enabled: isOpen && !loading && !hasErrors });

    return loading ? (
        <Loading size="small" elevated delay={0} />
    ) : (
        <Button data-test-id="createArtefactButton" affirmative onClick={onSubmit} disabled={hasErrors}>
            {label}
        </Button>
    );
}

export function CreateArtefactModal() {
    const MAX_SINGLEPLUGINBUTTONS = 2;

    const dispatch = useDispatch<AppDispatch>();
    const form = useForm();

    const [searchValue, setSearchValue] = useState("");
    const [documentationToShow, setDocumentationToShow] = useState<ArtefactDocumentation | undefined>(undefined);
    const documentationIsShown = React.useRef(false);
    documentationIsShown.current = !!documentationToShow;
    const [relatedPluginToSwitch, setRelatedPluginToSwitch] = useState<IPluginOverview | undefined>(undefined);
    const [actionLoading, setActionLoading] = useState(false);
    const [t] = useTranslation();

    const { maxFileUploadSize } = useSelector(commonSel.initialSettingsSelector);
    const modalStore = useSelector(commonSel.artefactModalSelector);
    const taskPluginOverviews = useSelector(commonSel.taskPluginOverviewsSelector);

    const {
        selectedArtefact: selectedArtefactFromStore,
        isOpen,
        artefactsList,
        cachedArtefactProperties,
        selectedDType,
        loading,
        updateExistingTask,
        error,
        info,
        newTaskPreConfiguration,
    }: IArtefactModal = modalStore;

    React.useEffect(() => {
        if (newTaskPreConfiguration?.taskPluginId && artefactsList) {
            const pluginOverview = artefactsList.find((plugin) => plugin.key === newTaskPreConfiguration.taskPluginId);
            if (pluginOverview) {
                dispatch(commonOp.getArtefactPropertiesAsync(pluginOverview));
            }
        }
    }, [newTaskPreConfiguration?.taskPluginId, artefactsList]);

    // The artefact that is selected from the artefact selection list. This can be pre-selected via the Redux state.
    // A successive 'Add' action will open the creation dialog for this artefact.
    const [toBeAddedState, _setToBeAdded] = React.useState<IPluginOverview | undefined>(selectedArtefactFromStore);
    const toBeAdded = useRef<IPluginOverview | undefined>(selectedArtefactFromStore);
    const toBeAddedKey = useRef<string | undefined>(selectedArtefactFromStore?.key);
    const lastSelectedClick = useRef<number>(0);
    const [isProjectImport, setIsProjectImport] = useState<boolean>(false);
    const [autoConfigPending, setAutoConfigPending] = useState(false);
    const autoConfigRequest = useRef<symbol>();
    const DOUBLE_CLICK_LIMIT_MS = 500;

    const taskPluginDetails = updateExistingTask?.taskPluginDetails;
    const updateTaskPluginDetails = React.useMemo<IPluginOverview | undefined>(
        () => taskPluginDetails ? { ...taskPluginDetails, key: taskPluginDetails.pluginId } : undefined,
        [taskPluginDetails],
    );
    const selectedArtefact: IPluginOverview | undefined = updateTaskPluginDetails ?? selectedArtefactFromStore;
    const selectedArtefactKey = React.useRef<string | undefined>();
    selectedArtefactKey.current = selectedArtefactFromStore?.key;
    const selectedArtefactTitle: string | undefined = selectedArtefact?.title;
    const [currentProject, setCurrentProject] = useState<ProjectIdAndLabel | undefined>(undefined);
    const [showProjectSelection, setShowProjectSelection] = useState<boolean>(false);
    const [formValueChanges, setFormValueChanges] = React.useState<{
        [key: string]: {
            initialValue: any;
            isModified: boolean;
        };
    }>({});
    const [infoMessage, setInfoMessage] = useState<InfoMessage | undefined>(undefined);
    const isEmptyWorkspace = useSelector(workspaceSel.isEmptyPageSelector);
    const { projectId } = useCurrentProjectTask();
    const effectiveProjectId = updateExistingTask?.projectId ?? currentProject?.id ?? projectId;
    const externalParameterUpdateMap = React.useRef(
        new Map<string, (value: { value: string; label?: string }) => any>(),
    );
    const templateParameters = React.useRef(new Set<string>());

    const invalidateAutoConfiguration = React.useCallback(() => {
        autoConfigRequest.current = undefined;
        setAutoConfigPending(false);
    }, []);

    React.useLayoutEffect(() => {
        invalidateAutoConfiguration();
        return () => {
            autoConfigRequest.current = undefined;
        };
    }, [isOpen, selectedArtefact?.key, updateExistingTask?.taskId, effectiveProjectId, invalidateAutoConfiguration]);

    const setToBeAdded = React.useCallback((plugin: IPluginOverview | undefined) => {
        toBeAdded.current = plugin;
        toBeAddedKey.current = plugin?.key;
        _setToBeAdded(plugin);
    }, []);
    const [taskActionResult, setTaskActionResult] = React.useState<{ label: string; message: string }>();
    const [taskActionLoading, setTaskActionLoading] = React.useState<string | null>(null);
    const [taskFormGeneralWarning, setTaskFormGeneralWarning] = React.useState<TaskFormReviewWarning | undefined>();
    const generalWarningTimeout = React.useRef<number | undefined>(undefined);
    const projectAcl = React.useRef<AccessControlConfig | undefined>(undefined);
    const preservedFieldValuesRef = React.useRef<Record<string, unknown> | undefined>(undefined);
    const artefactFormContext = React.useMemo(() => {
        if (!isOpen || isProjectImport || !selectedArtefact) {
            return undefined;
        }
        const artefactKind = selectedArtefact.key === DATA_TYPES.PROJECT ? "project" : "task";
        const targetProjectLabel = currentProject?.label;
        const selectedTaskType = updateExistingTask?.taskPluginDetails.taskType ?? selectedArtefact.taskType;
        return {
            artefactKind: artefactKind as "project" | "task",
            kind: "artefactForm" as const,
            operation: updateExistingTask ? ("update" as const) : ("create" as const),
            pluginId: selectedArtefact.pluginId ?? selectedArtefact.key,
            pluginLabel: selectedArtefact.title,
            ...(effectiveProjectId ? { projectId: effectiveProjectId } : {}),
            ...(targetProjectLabel ? { projectLabel: targetProjectLabel } : {}),
            ...(updateExistingTask
                ? {
                      taskId: updateExistingTask.taskId,
                      taskLabel: updateExistingTask.metaData.label,
                  }
                : {}),
            ...(selectedTaskType ? { taskType: selectedTaskType } : {}),
        };
    }, [currentProject?.label, effectiveProjectId, isOpen, isProjectImport, selectedArtefact, updateExistingTask]);
    useForegroundViewContext(artefactFormContext);

    const updateProjectAcl = React.useCallback((newProjectAcl: AccessControlConfig) => {
        projectAcl.current = newProjectAcl;
    }, []);

    const taskFormWarning = React.useCallback((warning?: TaskFormReviewWarning) => {
        if (generalWarningTimeout.current) {
            clearTimeout(generalWarningTimeout.current);
        }
        if (!warning) {
            setTaskFormGeneralWarning(undefined);
            return;
        }
        generalWarningTimeout.current = window.setTimeout(() => setTaskFormGeneralWarning(warning), 250);
    }, []);

    React.useEffect(() => {
        return () => {
            if (generalWarningTimeout.current) {
                clearTimeout(generalWarningTimeout.current);
            }
        };
    }, []);

    React.useEffect(() => {
        if (infoMessage?.removeAfterSeconds && infoMessage.removeAfterSeconds > 0) {
            const timeoutId = setTimeout(() => {
                setInfoMessage(undefined);
            }, infoMessage.removeAfterSeconds * 1000);
            return () => clearTimeout(timeoutId);
        }
    }, [infoMessage]);

    const registerError = React.useCallback((errorId: string, errorMessage: string, error: any) => {
        const diServerMessage = diErrorMessage(error);
        const errorDetails = diServerMessage ? ` Details: ${diServerMessage}` : "";
        const m = errorMessage.trim().endsWith(".")
            ? `${errorMessage}${errorDetails}`
            : `${errorMessage.trim()}.${errorDetails}`;
        const newError = {
            ...error,
            errorMessage: m,
            details: diErrorMessage(error),
            cause: error,
        };
        dispatch(commonOp.setModalError(newError));
    }, []);

    const resetModalError = (didTimeoutExpire: boolean = false) => {
        !didTimeoutExpire && dispatch(commonOp.setModalError({}));
    };

    const resetModalInfo = () => {
        dispatch(commonOp.setModalInfo(undefined));
    };

    // Function to set template parameter flag for a parameter
    const setTemplateFlag = React.useCallback((parameterId: string, isTemplate: boolean) => {
        if (isTemplate) {
            templateParameters.current.add(parameterId);
        } else {
            templateParameters.current.delete(parameterId);
        }
    }, []);

    const templateFlag = React.useCallback((parameterId: string) => templateParameters.current.has(parameterId), []);

    /** set the current Project when opening modal from a project
     * i.e project id already exists **/
    React.useEffect(() => {
        if (projectId && isOpen) {
            let cancelled = false;
            (async () => {
                try {
                    const projectLabel = (await requestProjectMetadata(projectId)).data.label;
                    if (!cancelled) {
                        setCurrentProject({ id: projectId, label: projectLabel });
                    }
                } catch (e) {
                    if (!cancelled) {
                        registerError(
                            "CreateArtefactModal-fetch-project-meta-data",
                            "Could not fetch project information",
                            e,
                        );
                    }
                }
            })();
            return () => {
                cancelled = true;
            };
        }
    }, [projectId, isOpen, registerError]);

    useEffect(() => {
        if (!isOpen) {
            // Reset modal when it was closed
            resetModal(true);
        } else {
            // Clear errors when freshly opened
            form.clearErrors();
        }
    }, [isOpen]);

    // Fetch Artefact list
    useEffect(() => {
        if (isOpen && !isEmptyWorkspace) {
            batch(() => {
                dispatch(commonOp.fetchAvailableDTypesAsync(projectId));
                dispatch(
                    commonOp.fetchArtefactsListAsync({
                        textQuery: searchValue,
                    }),
                );
            });
        } else {
            dispatch(commonOp.resetArtefactsList());
        }
    }, [isOpen, projectId]);

    const handleAdd = () => {
        if (toBeAddedKey.current === DATA_TYPES.PROJECT) {
            return dispatch(commonOp.selectArtefact(toBeAdded.current));
        } else if (toBeAdded.current) {
            dispatch(commonOp.getArtefactPropertiesAsync(toBeAdded.current));
        } else {
            console.error("No item plugin selected, cannot add new item!");
        }
    };

    const handleSearch = (textQuery: string) => {
        setSearchValue(textQuery);
        if (!isEmptyWorkspace) {
            dispatch(
                commonOp.fetchArtefactsListAsync({
                    textQuery,
                }),
            );
        }
    };

    const getWorkspaceProjects = async (textQuery: string = "") => {
        try {
            const payload: ISearchListRequest = {
                limit: 10,
                offset: 0,
                itemType: "project",
                textQuery,
            };
            const results = (await requestSearchList(payload)).results;
            return results;
        } catch (err) {
            registerError("CreateArtefactModal-getWorkspaceProjects", "Could not fetch project list.", err);
            return [];
        }
    };

    // Handles that an artefact is selected (highlighted) in the artefact selection list (not added, yet    )
    const handleArtefactSelect = (artefact: IPluginOverview) => {
        const now = Date.now();
        if (toBeAddedKey.current === artefact.key && now - lastSelectedClick.current < DOUBLE_CLICK_LIMIT_MS) {
            handleAdd();
        } else {
            setToBeAdded(artefact);
        }
        lastSelectedClick.current = now;
    };

    const handleShowEnhancedDescriptionClickHandler = (
        event,
        pluginOverview: IPluginOverview,
        namedAnchor?: string,
    ) => {
        event.preventDefault();
        event.stopPropagation();
        showEnhancedDescription(pluginOverview, namedAnchor);
    };

    const showEnhancedDescription = React.useCallback(
        (pluginOverview: IPluginOverview, namedAnchor?: string) => {
            const pluginDetails = cachedArtefactProperties[pluginOverview.key];
            setDocumentationToShow(
                pluginOverviewToArtefactDocumentation(
                    pluginOverview,
                    taskPluginOverviews,
                    cachedArtefactProperties,
                    pluginDetails,
                    namedAnchor,
                ),
            );

            if (!pluginDetails && pluginOverview.key !== "project") {
                void (async () => {
                    try {
                        const fetchedPluginDetails = await requestArtefactProperties(pluginOverview.key);
                        setDocumentationToShow((currentDocumentation) => {
                            if (
                                !currentDocumentation ||
                                currentDocumentation.key !== pluginOverview.key ||
                                currentDocumentation.namedAnchor !== namedAnchor
                            ) {
                                return currentDocumentation;
                            }
                            return pluginOverviewToArtefactDocumentation(
                                pluginOverview,
                                taskPluginOverviews,
                                cachedArtefactProperties,
                                fetchedPluginDetails,
                                namedAnchor,
                            );
                        });
                    } catch (error) {
                        registerError(
                            "CreateArtefactModal.showEnhancedDescription",
                            "Could not fetch plugin documentation.",
                            error,
                        );
                    }
                })();
            }
        },
        [taskPluginOverviews, cachedArtefactProperties, registerError],
    );

    const showDetailedParameterDocumentation = React.useCallback(
        (parameterId: string) => {
            if (selectedArtefact) {
                showEnhancedDescription(selectedArtefact, PARAMETER_DOC_PREFIX + parameterId);
            }
        },
        [selectedArtefact, showEnhancedDescription],
    );

    const handleEnter = (e) => {
        if (e.key === "Enter" && toBeAdded.current) {
            handleAdd();
        }
    };

    const handleBack = (closeModal?: boolean) => {
        // Ignore back or close actions when (task) documentation is shown, else the create/update dialog will also close.
        if (!documentationIsShown.current) {
            resetModal(closeModal);
        }
    };

    const taskType = React.useCallback(
        (artefactId): TaskType | "Project" => {
            if (artefactId === "project") {
                return "Project";
            } else {
                return (cachedArtefactProperties[artefactId] as IPluginDetails).taskType;
            }
        },
        [cachedArtefactProperties],
    );

    /** The parameters the current plugin declares; form fields of these names are parameters, not meta data. */
    const declaredPluginParameters = (): Record<string, unknown> | undefined => {
        if (updateExistingTask) {
            return updateExistingTask.taskPluginDetails.properties;
        }
        const key = selectedArtefactKey.current;
        return key ? (cachedArtefactProperties[key] as IPluginDetails | undefined)?.properties : undefined;
    };

    const handleCreate = React.useCallback(
        async (e: React.MouseEvent<HTMLElement> | KeyboardEvent) => {
            if ("key" in e && e.key === "Enter") {
                if (e.target instanceof HTMLButtonElement && e.target.popoverTargetAction === "toggle") {
                    // This should trigger a toggle, e.g. on an accordion element, do not trigger create.
                    return;
                }
            }
            e.preventDefault();
            setActionLoading(true);
            try {
                await form.handleSubmit(
                    async () => {
                        const formValues = form.getValues();
                        const type =
                            updateExistingTask?.taskPluginDetails.taskType ?? taskType(selectedArtefactKey.current);
                        let dataParameters: any;
                        if (type === "Dataset") {
                            dataParameters = commonOp.extractDataAttributes(formValues);
                        }
                        if (updateExistingTask) {
                            await dispatch(
                                commonOp.fetchUpdateTaskAsync(
                                    updateExistingTask.projectId,
                                    updateExistingTask.taskId,
                                    formValues,
                                    dataParameters,
                                    templateParameters.current,
                                    updateExistingTask?.alternativeUpdateFunction,
                                    updateExistingTask.taskPluginDetails.properties,
                                ),
                            );
                            updateExistingTask.successHandler?.({
                                projectId: updateExistingTask.projectId,
                                taskId: updateExistingTask.taskId,
                            });
                        } else {
                            await dispatch(
                                commonOp.createArtefactAsync(
                                    effectiveProjectId,
                                    formValues,
                                    type,
                                    dataParameters,
                                    templateParameters.current,
                                    newTaskPreConfiguration?.alternativeCallback,
                                    projectAcl.current?.groups,
                                ),
                            );
                            setSearchValue("");
                        }
                    },
                    (errors) => {
                        const errKey = Object.keys(errors)[0];
                        if (errKey) {
                            document.getElementById(errKey)?.scrollIntoView({
                                block: "start",
                                inline: "start",
                            });
                        }
                    },
                )();
            } catch (error) {
                registerError(
                    "CreateArtefactModal.handleCreate",
                    `Could not ${updateExistingTask ? "update" : "create"} task.`,
                    error,
                );
            } finally {
                setActionLoading(false);
            }
        },
        [form, updateExistingTask, taskType, effectiveProjectId, newTaskPreConfiguration?.alternativeCallback],
    );

    const closeModal = () => {
        setSearchValue("");
        resetModal(true);
        newTaskPreConfiguration?.onCloseCallback?.();
    };

    const handleSelectDType = (value: string) => {
        dispatch(commonOp.setSelectedArtefactDType(value));
    };

    const resetModal = (closeModal?: boolean) => {
        invalidateAutoConfiguration();
        templateParameters.current = new Set<string>();
        setIsProjectImport(false);
        setToBeAdded(undefined);
        setCurrentProject(undefined);
        setTaskActionResult(undefined);
        if (generalWarningTimeout.current) {
            clearTimeout(generalWarningTimeout.current);
            generalWarningTimeout.current = undefined;
        }
        setTaskFormGeneralWarning(undefined);
        externalParameterUpdateMap.current = new Map();
        preservedFieldValuesRef.current = undefined;
        form.reset(Object.create(null));
        setFormValueChanges({});
        form.clearErrors();
        dispatch(commonOp.resetArtefactModal(closeModal));
    };

    const switchToProjectImport = () => {
        setIsProjectImport(true);
    };

    /**
     * Tracks changes. When the changed deviate from the initial value it will set a isModified flag.
     */
    const detectFormChange = (key: string, val: any, oldValue: any) => {
        if (formValueChanges[key]) {
            const initialValue = formValueChanges[key].initialValue;
            if (initialValue !== val) {
                formValueChanges[key].isModified = true;
            } else {
                formValueChanges[key].isModified = false;
            }
        } else {
            formValueChanges[key] = { initialValue: oldValue, isModified: true };
        }
    };

    /**
     *
     * Returns true if any item parameter has been modified. Specific metadata fields can be excluded depending on the reset flow.
     * @returns {boolean}
     */
    const hasModifiedValuesOutside = (ignoredFields: Set<string>): boolean => {
        for (let field in formValueChanges) {
            if (!ignoredFields.has(field) && formValueChanges[field].isModified) {
                return true;
            }
        }
        return false;
    };

    const hasModifiedValuesForRelatedPluginSwitch = (): boolean =>
        hasModifiedValuesOutside(relatedPluginSwitchPreservedFields);

    const hasModifiedValuesForProjectChange = (): boolean => hasModifiedValuesOutside(projectChangePreservedFields);

    const resetFormPreservingFields = (preservedFields: Set<string>) => {
        invalidateAutoConfiguration();
        const resetValue = Object.create(null);
        const currentValues = form.getValues();
        preservedFields.forEach((field) => {
            if (Object.prototype.hasOwnProperty.call(currentValues, field)) {
                resetValue[field] = currentValues[field];
            }
        });
        // Also kept in a ref, because the form values do not survive the switch to the next task form
        preservedFieldValuesRef.current = { ...resetValue };
        form.reset(resetValue);
        setFormValueChanges({});
    };

    const resetFormForProjectChange = () => resetFormPreservingFields(projectChangePreservedFields);

    const resetFormForRelatedPluginSwitch = () => resetFormPreservingFields(relatedPluginSwitchPreservedFields);

    /**
     * sets to selected project from ProjectSelection
     * @param item Project
     */
    const updateCurrentSelectedProject = (item: ProjectIdAndLabel) => {
        setShowProjectSelection(false);
        setCurrentProject(item);
    };

    const switchToRelatedPlugin = (relatedPlugin: IPluginOverview) => {
        resetFormForRelatedPluginSwitch();
        setDocumentationToShow(undefined);
        setRelatedPluginToSwitch(undefined);
        dispatch(commonOp.getArtefactPropertiesAsync(relatedPlugin));
    };

    const handleRelatedPluginSwitch = (relatedPlugin: IPluginOverview) => {
        if (hasModifiedValuesForRelatedPluginSwitch()) {
            setRelatedPluginToSwitch(relatedPlugin);
        } else {
            switchToRelatedPlugin(relatedPlugin);
        }
    };

    /**
     * Adds Notification Icon and ProjectSelection component to task form.
     * @param artefactForm
     * @returns
     */
    const addChangeProjectHandler = (artefactForm: React.JSX.Element): React.JSX.Element => {
        if (
            currentProject &&
            (newTaskPreConfiguration?.showProjectChangeWidget == null ||
                newTaskPreConfiguration?.showProjectChangeWidget)
        )
            return (
                <>
                    {showProjectSelection ? (
                        <ProjectSelection
                            resetForm={resetFormForProjectChange}
                            setCurrentProject={updateCurrentSelectedProject}
                            modifiedValuesExist={hasModifiedValuesForProjectChange}
                            selectedProject={currentProject}
                            onClose={() => setShowProjectSelection(false)}
                            getWorkspaceProjects={getWorkspaceProjects}
                        />
                    ) : (
                        <Notification
                            message={`${t("CreateModal.projectContext.selectedProject", "Selected project")}: ${
                                currentProject.label
                            }`}
                            actions={
                                <IconButton
                                    data-test-id="project-selection-btn"
                                    name="item-edit"
                                    text={t(
                                        "CreateModal.projectContext.changeProjectButton",
                                        "Select a different project",
                                    )}
                                    onClick={() => setShowProjectSelection(true)}
                                />
                            }
                        />
                    )}
                    <Spacing size="tiny" vertical />
                    {artefactForm}
                </>
            );
        return artefactForm;
    };

    const projectArtefactSelected = selectedArtefactKey.current === DATA_TYPES.PROJECT;

    let artefactForm: React.JSX.Element | null = null;

    /** if no current Project context, redirect to project selection first */
    if (selectedArtefactKey.current && !currentProject) {
        artefactForm = (
            <ProjectSelection
                resetForm={resetFormForProjectChange}
                modifiedValuesExist={hasModifiedValuesForProjectChange}
                setCurrentProject={updateCurrentSelectedProject}
                selectedProject={currentProject}
                onClose={() => setShowProjectSelection(false)}
                getWorkspaceProjects={getWorkspaceProjects}
            />
        );
    }

    const registerForExternalChanges = React.useCallback(
        (paramId: string, handleUpdates: (value: { value: string; label?: string }) => any) => {
            externalParameterUpdateMap.current.set(paramId, handleUpdates);
        },
        [],
    );

    const propagateExternallyChangedParameterValue = React.useCallback((fullParamId: string, value: string) => {
        externalParameterUpdateMap.current.get(fullParamId)?.({ value });
    }, []);

    if (updateExistingTask) {
        // Task update
        artefactForm = (
            <TaskForm
                form={form}
                detectChange={detectFormChange}
                artefact={updateExistingTask.taskPluginDetails}
                projectId={updateExistingTask.projectId}
                taskId={updateExistingTask.taskId}
                updateTask={{
                    parameterValues: updateExistingTask.currentParameterValues,
                    dataParameters: updateExistingTask.dataParameters,
                    variableTemplateValues: objectToFlatRecord(updateExistingTask.currentTemplateValues, {}, false),
                }}
                parameterCallbacks={{
                    setTemplateFlag,
                    registerForExternalChanges,
                    templateFlag,
                    showDetailedParameterDocumentation,
                }}
                // Close modal immediately from update dialog
                goBackOnEscape={() => handleBack(true)}
                propagateExternallyChangedParameterValue={propagateExternallyChangedParameterValue}
                showWarningMessage={taskFormWarning}
            />
        );
    } else {
        // Project / task creation
        if (selectedArtefactKey.current) {
            if (projectArtefactSelected) {
                artefactForm = (
                    <ProjectForm form={form} goBackOnEscape={handleBack} updateProjectAcl={updateProjectAcl} />
                );
            } else {
                const detailedArtefact = cachedArtefactProperties[selectedArtefactKey.current];
                if (detailedArtefact && effectiveProjectId) {
                    let updatedNewTaskPreConfiguration: TaskPreConfiguration | undefined = {
                        ...newTaskPreConfiguration,
                    };
                    if (newTaskPreConfiguration?.metaDataFactoryFunction) {
                        const generatedMetaData = newTaskPreConfiguration.metaDataFactoryFunction(detailedArtefact);
                        updatedNewTaskPreConfiguration = {
                            ...updatedNewTaskPreConfiguration,
                            metaData: {
                                ...newTaskPreConfiguration?.metaData,
                                ...generatedMetaData,
                            },
                        };
                    }
                    artefactForm = addChangeProjectHandler(
                        <TaskForm
                            detectChange={detectFormChange}
                            form={form}
                            artefact={detailedArtefact}
                            projectId={effectiveProjectId}
                            parameterCallbacks={{
                                setTemplateFlag,
                                registerForExternalChanges,
                                templateFlag,
                                showDetailedParameterDocumentation,
                            }}
                            goBackOnEscape={handleBack}
                            newTaskPreConfiguration={updatedNewTaskPreConfiguration}
                            propagateExternallyChangedParameterValue={propagateExternallyChangedParameterValue}
                            showWarningMessage={taskFormWarning}
                            preservedFieldValues={preservedFieldValuesRef}
                        />,
                    );
                }
            }
        }
    }

    const showProjectItem = searchValue
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .every((searchWord) => "project".includes(searchWord));
    const hiddenItemTypes = new Set<string>(newTaskPreConfiguration?.itemTypeBlackList ?? []);

    // Filter artefact list and add project item
    let artefactListWithProject: IPluginOverview[] = artefactsList
        .filter(
            (artefact) =>
                !(artefact.taskType && hiddenItemTypes.has(routerOp.itemTypeToPath(artefact.taskType))) &&
                (selectedDType === "all" ||
                    (artefact.taskType && routerOp.itemTypeToPath(artefact.taskType) === selectedDType)),
        )
        .sort((a, b) => a.title!.localeCompare(b.title!));
    const removeProjectCategoryAndItem = newTaskPreConfiguration && !newTaskPreConfiguration.showProjectItem;
    if (removeProjectCategoryAndItem) {
        hiddenItemTypes.add("project");
    }
    if (
        showProjectItem &&
        (selectedDType === "all" || selectedDType === "project") &&
        !hiddenItemTypes.has("project")
    ) {
        artefactListWithProject = [
            {
                key: DATA_TYPES.PROJECT,
                title: uppercaseFirstChar(t("common.dataTypes.project")),
                description: t(
                    "common.dataTypes.projectDesc",
                    "Projects let you group related items. All items that depend on each other need to be in the same project.",
                ),
            },
            ...artefactListWithProject,
        ];
    }

    // Rank title matches higher
    if (searchValue.trim() !== "") {
        const regex = highlighterUtils.createMultiWordRegex(highlighterUtils.extractSearchWords(searchValue), false);
        const titleMatches: IPluginOverview[] = [];
        const nonTitleMatches: IPluginOverview[] = [];
        artefactListWithProject.forEach((artefactItem) => {
            if (artefactItem.title && regex.test(artefactItem.title)) {
                titleMatches.push(artefactItem);
            } else {
                nonTitleMatches.push(artefactItem);
            }
        });
        titleMatches.sort((a, b) => (a.title!!.length < b.title!!.length ? -1 : 1));
        artefactListWithProject = [...titleMatches, ...nonTitleMatches];
    }

    React.useEffect(() => {
        if (artefactListWithProject.length > 0 && searchValue) {
            setToBeAdded(artefactListWithProject[0]);
        } else {
            setToBeAdded(undefined);
        }
    }, [artefactListWithProject.map((item) => item.key).join("|"), selectedDType]);

    const handleAutoConfigure = async (projectId: string, artefactId: string) => {
        const request = Symbol();
        autoConfigRequest.current = request;
        const isCurrent = () => autoConfigRequest.current === request;
        setAutoConfigPending(true);
        try {
            if (!(await form.trigger()) || !isCurrent()) return;
            resetModalError();
            const { parameters, variableTemplateParameters } = commonOp.splitParameterAndVariableTemplateParameters(
                commonOp.extractParameterValues(form.getValues(), declaredPluginParameters()),
                templateParameters.current,
            );
            const parameterData = commonOp.buildStringValuedObject(parameters);
            const variableTemplateData = commonOp.buildStringValuedObject(variableTemplateParameters);
            const requestBody: DatasetTaskPlugin<any> = {
                taskType: taskType(artefactId) as TaskType,
                type: artefactId,
                parameters: parameterData,
                templates: variableTemplateData as Record<string, string>,
            };
            const parameterChanges: Record<string, string> = (
                await requestAutoConfiguredDataset(projectId, requestBody)
            ).data.parameters;
            if (!isCurrent()) return;
            const formValues = form.getValues();
            let valuesUpdated = 0;
            let firstUpdatedParamId: string | undefined;
            Object.entries(parameterChanges).forEach(([paramId, value]) => {
                if (
                    formValues[paramId] != null &&
                    `${formValues[paramId]}` !== value &&
                    externalParameterUpdateMap.current.has(paramId)
                ) {
                    externalParameterUpdateMap.current.get(paramId)!({ value });
                    valuesUpdated += 1;
                    if (!firstUpdatedParamId) {
                        firstUpdatedParamId = paramId;
                    }
                }
            });
            if (firstUpdatedParamId) {
                document.getElementById(firstUpdatedParamId)?.scrollIntoView({ behavior: "smooth", block: "center" });
            }
            setInfoMessage({
                message: t("CreateModal.autoConfigParametersUpdated", { number: valuesUpdated }),
                removeAfterSeconds: 5,
            });
        } catch (ex) {
            if (isCurrent()) {
                registerError("CreateArtefactModal.handleAutConfigure", "Auto-configuration has failed.", ex);
            }
        } finally {
            if (isCurrent()) invalidateAutoConfiguration();
        }
    };

    const isCreationUpdateDialog = selectedArtefactKey.current || updateExistingTask;
    const additionalButtons: React.JSX.Element[] = [];
    if (
        effectiveProjectId &&
        ((updateExistingTask && updateExistingTask.taskPluginDetails.autoConfigurable) ||
            (selectedArtefactKey.current && cachedArtefactProperties[selectedArtefactKey.current]?.autoConfigurable))
    ) {
        additionalButtons.push(
            <Button
                outlined
                data-test-id={"autoConfigureItem-btn"}
                key="autoConfig"
                tooltip={t("CreateModal.autoConfigTooltip")}
                onClick={() =>
                    handleAutoConfigure(
                        effectiveProjectId,
                        selectedArtefactKey.current ?? updateExistingTask!.taskPluginDetails.pluginId,
                    )
                }
                loading={autoConfigPending}
            >
                {t("CreateModal.autoConfigButton")}
            </Button>,
        );
    }

    const pluginActions: React.JSX.Element[] = [];
    if (selectedArtefact?.actions) {
        const describedActions = Object.entries(selectedArtefact.actions);
        pluginActions.push(
            ...describedActions.map(([actionKey, action]) => {
                const executeAction = async () => {
                    try {
                        setTaskActionLoading(actionKey);
                        const project = updateExistingTask?.projectId || currentProject?.id || projectId;
                        if (!project) return;
                        const { parameters, variableTemplateParameters } =
                            commonOp.splitParameterAndVariableTemplateParameters(
                                commonOp.extractParameterValues(form.getValues(), declaredPluginParameters()),
                                templateParameters.current,
                            );
                        const parameterData = commonOp.buildStringValuedObject(parameters);
                        const variableTemplateData = commonOp.buildStringValuedObject(variableTemplateParameters);
                        const result = await performAction({
                            projectId: project,
                            taskId: updateExistingTask?.taskId ?? "task",
                            actionKey,
                            taskPayload: {
                                taskType: (updateExistingTask?.taskPluginDetails.taskType ??
                                    taskType(selectedArtefactKey.current)) as TaskType,
                                type: selectedArtefact.key,
                                parameters: {
                                    ...parameterData,
                                },
                                templates: {
                                    ...variableTemplateData,
                                },
                            },
                        });
                        resetModalError();
                        setTaskActionResult({ label: action.label, message: result.data.message });
                    } catch (err) {
                        setTaskActionResult(undefined);
                        registerError("CreateArtefactModal.action", `Could not perform action '${action.label}'.`, err);
                    } finally {
                        setTaskActionLoading(null);
                    }
                };
                return describedActions.length > MAX_SINGLEPLUGINBUTTONS ? (
                    <MenuItem
                        text={action.label}
                        tooltip={action.description}
                        data-test-id={`${actionKey}-btn`}
                        key={actionKey}
                        onClick={executeAction}
                        icon={
                            action.icon ? (
                                <Depiction image={<img src={action.icon} />} forceInlineSvg ratio="1:1" size="tiny" />
                            ) : undefined
                        }
                    />
                ) : (
                    <Button
                        outlined
                        fill
                        ellipsizeText
                        disabled={!!taskActionLoading}
                        data-test-id={`${actionKey}-btn`}
                        key={actionKey}
                        onClick={executeAction}
                        tooltip={action.description}
                        icon={
                            taskActionLoading == actionKey ? (
                                <Spinner size="tiny" />
                            ) : action.icon ? (
                                <Depiction image={<img src={action.icon} />} forceInlineSvg ratio="1:1" size="tiny" />
                            ) : undefined
                        }
                    >
                        {action.label}
                    </Button>
                );
            }),
        );
    }

    const pluginActionsMenu =
        pluginActions.length > MAX_SINGLEPLUGINBUTTONS
            ? [
                  <ContextMenu
                      key="menu-pluginactions"
                      disabled={!!taskActionLoading}
                      togglerElement={
                          <Button
                              outlined
                              disabled={!!taskActionLoading}
                              text={t("CreateModal.pluginActions")}
                              rightIcon={taskActionLoading ? <Spinner size="tiny" /> : "toggler-caretdown"}
                          />
                      }
                  >
                      {pluginActions}
                  </ContextMenu>,
              ]
            : pluginActions;

    const headerOptions: React.JSX.Element[] = [];
    if (selectedArtefactTitle && (selectedArtefact?.markdownDocumentation || selectedArtefact?.description)) {
        headerOptions.push(
            <IconButton
                key={"show-enhanced-description-btn"}
                data-test-id="show-enhanced-description-btn"
                name="item-question"
                onClick={(e) => handleShowEnhancedDescriptionClickHandler(e, selectedArtefact)}
            />,
        );
    }

    const updateModalTitle = (updateData: IProjectTaskUpdatePayload) => updateData.metaData.label ?? updateData.taskId;
    const notifications: React.JSX.Element[] = [];

    if (!!error.detail || !!error.errorMessage || !!error.body?.taskLoadingError?.errorMessage || error.isFetchError) {
        // Special case for fix task loading error
        const taskLoadingError = error.body?.taskLoadingError?.errorMessage ? (
            <div
                data-test-id={"action-error-notification"}
            >{`${error.body.detail} ${error.body?.taskLoadingError?.errorMessage}`}</div>
        ) : undefined;
        const actionFailed = () => {
            const actionValue = updateExistingTask ? t("common.action.update") : t("common.action.create");
            const errorMessage = (diErrorMessage(error) ?? "Unknown error").replace(/^(assertion failed: )/, "");
            return t("common.messages.actionFailed", {
                action: actionValue,
                error: errorMessage,
            });
        };

        notifications.push(
            <Notification
                key={"errorNotification"}
                onDismiss={resetModalError}
                message={taskLoadingError || error.errorMessage || actionFailed()}
                intent="danger"
            />,
        );
    }

    if (info) {
        notifications.push(
            <Notification key={"infoNotification"} onDismiss={resetModalInfo} message={info} timeout={30000} />,
        );
    }

    if (infoMessage) {
        notifications.push(<Notification key={"infoMessage"} message={infoMessage.message} />);
    }

    if (projectArtefactSelected) {
        notifications.push(
            <Notification
                key={"ProjectNotSelectedNote"}
                message={t("ProjectImportModal.restoreNotice", "Want to restore an existing project?")}
                actions={[
                    <Button
                        data-test-id="project-import-link"
                        key="importProject"
                        onClick={switchToProjectImport}
                        href="#import-project"
                    >
                        {t("ProjectImportModal.restoreStarter", "Import project file")}
                    </Button>,
                ]}
            />,
        );
    }

    if (taskFormGeneralWarning) {
        notifications.push(
            <Notification
                key={"generalWarning"}
                data-test-id="task-form-dependent-values-warning"
                intent="warning"
                message={taskFormGeneralWarning.message}
                actions={
                    taskFormGeneralWarning.onClearHighlightedValues
                        ? [
                              <Button
                                  data-test-id="task-form-clear-highlighted-dependent-values"
                                  key="clear-highlighted-dependent-values"
                                  disruptive
                                  onClick={taskFormGeneralWarning.onClearHighlightedValues}
                              >
                                  {t("form.taskForm.clearHighlightedValues")}
                              </Button>,
                          ]
                        : undefined
                }
                onDismiss={() => {
                    taskFormGeneralWarning.onDismiss?.();
                    setTaskFormGeneralWarning(undefined);
                }}
            />,
        );
    }

    if (taskActionResult) {
        notifications.push(
            <Notification
                key={"taskActionResult"}
                intent="success"
                message={
                    <Accordion whitespaceSize={"none"}>
                        <AccordionItem
                            open={(taskActionResult?.message ?? "").length < 500}
                            label={taskActionResult?.label}
                            noBorder
                            fullWidth
                        >
                            <Spacing size="small" />
                            <Markdown
                                htmlContentBlockProps={{
                                    style: {
                                        maxHeight: "25vh",
                                        overflow: "auto",
                                    },
                                }}
                            >
                                {taskActionResult?.message ?? ""}
                            </Markdown>
                        </AccordionItem>
                    </Accordion>
                }
                actions={[
                    <IconButton
                        key="cancel"
                        name="navigation-close"
                        text={t("common.action.close")}
                        onClick={() => {
                            setTaskActionResult(undefined);
                        }}
                    />,
                ]}
            />,
        );
    }

    const createDialog = (
        <SimpleDialog
            size="large"
            preventSimpleClosing={!!artefactForm || searchValue.trim().length > 0}
            hasBorder
            title={
                updateExistingTask
                    ? updateExistingTask.alternativeTitle
                        ? updateExistingTask.alternativeTitle
                        : t("CreateModal.updateTitle", {
                              type: `'${updateModalTitle(updateExistingTask)}' (${
                                  updateExistingTask.taskPluginDetails.title
                              })`,
                          })
                    : selectedArtefactTitle
                      ? t("CreateModal.createTitle", { type: selectedArtefactTitle })
                      : t("CreateModal.createTitleGeneric")
            }
            headerOptions={headerOptions}
            onClose={closeModal}
            isOpen={isOpen}
            actions={
                isCreationUpdateDialog
                    ? [
                          <SubmitArtefactAction
                              key="create"
                              control={form.control}
                              isOpen={isOpen}
                              loading={actionLoading}
                              label={updateExistingTask ? t("common.action.update") : t("common.action.create")}
                              onSubmit={handleCreate}
                          />,
                          ...(!actionLoading
                              ? [
                                    <Button key="cancel" data-test-id="create-dialog-cancel-btn" onClick={closeModal}>
                                        {t("common.action.cancel")}
                                    </Button>,
                                    <CardActionsAux key="aux">
                                        {!updateExistingTask && (
                                            <>
                                                <Button
                                                    data-test-id={"create-dialog-back-btn"}
                                                    key="back"
                                                    onClick={() => handleBack(false)}
                                                >
                                                    {t("common.words.back", "Back")}
                                                </Button>
                                                {additionalButtons.length + pluginActions.length > 0 && (
                                                    <Spacing vertical hasDivider />
                                                )}
                                            </>
                                        )}
                                        {additionalButtons}
                                        {pluginActionsMenu}
                                    </CardActionsAux>,
                                ]
                              : []),
                      ]
                    : [
                          <Button
                              key="add"
                              affirmative={true}
                              onClick={handleAdd}
                              disabled={!toBeAddedState?.key}
                              data-test-id={"item-add-btn"}
                          >
                              {t("common.action.add")}
                          </Button>,
                          <Button data-test-id="create-dialog-cancel-btn" key="cancel" onClick={closeModal}>
                              {t("common.action.cancel")}
                          </Button>,
                          <CardActionsAux key="aux">
                              {additionalButtons}
                              {pluginActionsMenu}
                          </CardActionsAux>,
                      ]
            }
            actionsProps={{ noWrap: true }}
            notifications={
                notifications.length > 0
                    ? notifications.map((notification, idx) => (
                          <Fragment key={notification.key}>
                              {notification}
                              {idx < notifications.length - 1 && <Spacing size="small" />}
                          </Fragment>
                      ))
                    : undefined
            }
        >
            {
                <>
                    {artefactForm ? (
                        <>{artefactForm}</>
                    ) : (
                        <Grid>
                            <GridRow>
                                <GridColumn small>
                                    <ArtefactTypesList onSelect={handleSelectDType} typesToRemove={hiddenItemTypes} />
                                </GridColumn>
                                <GridColumn>
                                    <SearchBar
                                        textQuery={searchValue}
                                        focusOnCreation={true}
                                        onSearch={handleSearch}
                                        onEnter={handleAdd}
                                        disableEnterDuringPendingSearch={true}
                                    />
                                    <Spacing />
                                    {loading ? (
                                        <Loading
                                            description={t("CreateModal.loading", "Loading artefact type list.")}
                                            delay={0}
                                        />
                                    ) : artefactListWithProject.length === 0 ? (
                                        <Notification message={t("CreateModal.noMatch", "No match found.")} />
                                    ) : (
                                        <OverviewItemList
                                            data-test-id="item-to-create-selection-list"
                                            hasSpacing
                                            columns={2}
                                        >
                                            {artefactListWithProject.map((artefact) => {
                                                const description =
                                                    artefact.markdownDocumentation || artefact.description || "";
                                                return (
                                                    <Card
                                                        isOnlyLayout
                                                        key={artefact.key}
                                                        className={
                                                            toBeAddedState?.key === artefact.key
                                                                ? ClassNames.Intent.ACCENT
                                                                : ""
                                                        }
                                                    >
                                                        <OverviewItem
                                                            hasSpacing
                                                            data-test-id={`artefact-plugin-${artefact.key}`}
                                                            onClick={() => handleArtefactSelect(artefact)}
                                                            onKeyDown={handleEnter}
                                                        >
                                                            <OverviewItemDepiction>
                                                                <ItemDepiction
                                                                    itemType={artefact.taskType}
                                                                    pluginId={artefact.key}
                                                                />
                                                            </OverviewItemDepiction>
                                                            <OverviewItemDescription>
                                                                <OverviewItemLine>
                                                                    <strong>
                                                                        <Highlighter
                                                                            label={artefact.title}
                                                                            searchValue={searchValue}
                                                                        />
                                                                    </strong>
                                                                </OverviewItemLine>
                                                                <OverviewItemLine small>
                                                                    <OverflowText
                                                                        useHtmlElement="p"
                                                                        title={artefact.description}
                                                                    >
                                                                        <Highlighter
                                                                            label={artefact.description}
                                                                            searchValue={searchValue}
                                                                        />
                                                                    </OverflowText>
                                                                </OverviewItemLine>
                                                            </OverviewItemDescription>
                                                            {description ? (
                                                                <OverviewItemActions>
                                                                    <IconButton
                                                                        data-test-id={`artefact-plugin-${artefact.key}-documentation-btn`}
                                                                        name="item-question"
                                                                        onClick={(e) => {
                                                                            handleShowEnhancedDescriptionClickHandler(
                                                                                e,
                                                                                artefact,
                                                                            );
                                                                        }}
                                                                    />
                                                                </OverviewItemActions>
                                                            ) : null}
                                                        </OverviewItem>
                                                    </Card>
                                                );
                                            })}
                                        </OverviewItemList>
                                    )}
                                </GridColumn>
                            </GridRow>
                        </Grid>
                    )}
                    {documentationToShow && (
                        <PluginDocumentationModal
                            documentationToShow={documentationToShow}
                            onClose={() => {
                                setDocumentationToShow(undefined);
                                setRelatedPluginToSwitch(undefined);
                            }}
                            onSwitchToRelatedPlugin={updateExistingTask ? undefined : handleRelatedPluginSwitch}
                        />
                    )}
                    <RelatedPluginSwitchWarningModal
                        pluginToSwitch={relatedPluginToSwitch}
                        onClose={() => setRelatedPluginToSwitch(undefined)}
                        onConfirm={switchToRelatedPlugin}
                    />
                </>
            }
        </SimpleDialog>
    );
    return isProjectImport ? (
        <ProjectImportModal
            close={closeModal}
            back={() => setIsProjectImport(false)}
            maxFileUploadSizeBytes={maxFileUploadSize}
        />
    ) : (
        <CreateArtefactModalContext.Provider
            value={{
                registerModalError: registerError,
            }}
        >
            {isOpen ? createDialog : null}
        </CreateArtefactModalContext.Provider>
    );
}

const pluginOverviewLabel = (pluginOverview: Pick<IPluginOverview, "key" | "pluginId" | "title">) =>
    pluginOverview.title ?? pluginOverview.pluginId ?? pluginOverview.key;

interface RelatedPluginSwitchWarningModalProps {
    pluginToSwitch?: IPluginOverview;
    onClose: () => void;
    onConfirm: (plugin: IPluginOverview) => void;
}

const RelatedPluginSwitchWarningModal = ({
    pluginToSwitch,
    onClose,
    onConfirm,
}: RelatedPluginSwitchWarningModalProps) => {
    const [t] = useTranslation();

    if (!pluginToSwitch) {
        return null;
    }

    return (
        <AlertDialog
            data-test-id="related-plugin-switch-warning-modal"
            warning
            size="tiny"
            isOpen
            title={t("CreateModal.relatedPlugins.switchWarningTitle")}
            onClose={onClose}
            actions={[
                <Button
                    data-test-id="related-plugin-switch-confirm-btn"
                    affirmative
                    key="switch"
                    onClick={() => onConfirm(pluginToSwitch)}
                >
                    {t("CreateModal.relatedPlugins.switchAction", {
                        pluginLabel: pluginOverviewLabel(pluginToSwitch),
                    })}
                </Button>,
                <Button data-test-id="related-plugin-switch-cancel-btn" key="cancel" onClick={onClose}>
                    {t("common.action.cancel")}
                </Button>,
            ]}
        >
            <HtmlContentBlock>
                <p>{t("CreateModal.relatedPlugins.switchWarningMessage")}</p>
            </HtmlContentBlock>
        </AlertDialog>
    );
};

const pluginDetailsToPluginOverview = (pluginDetails: IPluginDetails): IPluginOverview => {
    return {
        key: pluginDetails.pluginId,
        title: pluginDetails.title,
        description: pluginDetails.description,
        taskType: pluginDetails.taskType,
        categories: pluginDetails.categories,
        markdownDocumentation: pluginDetails.markdownDocumentation,
    };
};

const relatedPluginsToDocumentation = (
    relatedPlugins: RelatedPlugin[] | undefined,
    allPluginOverviews: IPluginOverview[],
    cachedArtefactProperties: Record<string, IPluginDetails>,
): RelatedPluginDocumentation[] | undefined => {
    if (!relatedPlugins?.length) {
        return undefined;
    }

    return relatedPlugins.map((relatedPlugin) => {
        const overview =
            allPluginOverviews.find(
                (artefact) => artefact.pluginId === relatedPlugin.id || artefact.key === relatedPlugin.id,
            ) ??
            (cachedArtefactProperties[relatedPlugin.id]
                ? pluginDetailsToPluginOverview(cachedArtefactProperties[relatedPlugin.id])
                : {
                      key: relatedPlugin.id,
                      title: relatedPlugin.id,
                      description: relatedPlugin.description,
                  });

        return {
            plugin: overview,
            description: relatedPlugin.description || overview.description || "",
        };
    });
};

const pluginOverviewToArtefactDocumentation = (
    pluginOverview: IPluginOverview,
    allPluginOverviews: IPluginOverview[],
    cachedArtefactProperties: Record<string, IPluginDetails>,
    pluginDetails?: IPluginDetails,
    namedAnchor?: string,
): ArtefactDocumentation => {
    const resolvedPluginDetails = pluginDetails ?? cachedArtefactProperties[pluginOverview.key];
    return {
        key: pluginOverview.key,
        title: resolvedPluginDetails?.title ?? pluginOverview.title,
        description: resolvedPluginDetails?.description ?? pluginOverview.description,
        markdownDocumentation: resolvedPluginDetails?.markdownDocumentation ?? pluginOverview.markdownDocumentation,
        namedAnchor,
        relatedPlugins: relatedPluginsToDocumentation(
            resolvedPluginDetails?.relatedPlugins,
            allPluginOverviews,
            cachedArtefactProperties,
        ),
    };
};
