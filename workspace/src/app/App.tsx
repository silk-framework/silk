import React, { useEffect } from "react";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { useDispatch } from "react-redux";

import { commonOp } from "@ducks/common";
import { AppDispatch } from "./store/configureStore";
import { GlobalContextsWrapper } from "./GlobalContextsWrapper";

export default function App({ router }: { router: ReturnType<typeof createBrowserRouter> }) {
    const dispatch = useDispatch<AppDispatch>();

    useEffect(() => {
        dispatch(commonOp.fetchCommonSettingsAsync());
        dispatch(commonOp.fetchExportTypesAsync());
    }, [dispatch]);
    return (
        <GlobalContextsWrapper>
            <RouterProvider router={router} useTransitions={false} />
        </GlobalContextsWrapper>
    );
}
