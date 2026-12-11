import { combineReducers } from "@reduxjs/toolkit";

import workspace from "@ducks/workspace";
import common from "@ducks/common";
import routerReducers from "@ducks/router";
import { Reducer, Action } from "redux";
import { IStore } from "./typings/IStore";
import error from "@ducks/error";

const reducers: Reducer<IStore, Action> = combineReducers({
    common: common.reducer,
    workspace,
    error,
    router: routerReducers,
});

export default reducers;
