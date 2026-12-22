import React from "react";
import { Link, Pagination, Spacing } from "@eccenca/gui-elements";
import { useTranslation } from "react-i18next";
import { GlobalTableContext } from "../../../GlobalContextsWrapper";
import { IPaginationState } from "../../../store/typings";

interface AppPaginationProps {
    pagination: IPaginationState;
    /** The list's page size from its table settings. */
    pageSize: number;
    onChangeSelect: (page: number, pageSize: number) => void;
    pageSizes: number[];
}

export function AppPagination({ pagination, pageSize, onChangeSelect, pageSizes }: AppPaginationProps) {
    const [t] = useTranslation();
    const { updateGlobalTableSettings } = React.useContext(GlobalTableContext);

    const totalGreaterThanMinPageSize = pagination.total > Math.min(pageSize, ...pageSizes);
    const invalidPage = pagination.current !== 1 && Math.ceil(pagination.total / pageSize) < pagination.current;

    if (invalidPage) {
        return (
            <div>
                <Spacing size={"tiny"} />
                {t("Pagination.invalidPageError")}
                <Link href={"#"} onClick={() => onChangeSelect(1, pageSize)}>
                    {t("Pagination.backToPage1")}
                </Link>
                .
            </div>
        );
    } else if (totalGreaterThanMinPageSize) {
        return (
            <Pagination
                onChange={({ page, pageSize }) => {
                    onChangeSelect(page, pageSize);
                    updateGlobalTableSettings({ pageSize });
                }}
                title={String(pageSize)}
                totalItems={pagination.total}
                pageSizes={pageSizes}
                page={pagination.current}
                pageSize={pageSize}
                backwardText={t("Pagination.backwardText", "Previous page")}
                forwardText={t("Pagination.forwardText", "Next page")}
                itemsPerPageText={t("Pagination.itemsPerPage", "Items per page:")}
                itemRangeText={(min, max, total) => t("Pagination.itemRangeText", { min: min, max: max, total: total })}
                pageRangeText={(current, total) => t("Pagination.pageRangeText", { total })}
            />
        );
    } else {
        return null;
    }
}
