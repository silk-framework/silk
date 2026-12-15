import React from "react";
import { useLocation, useNavigate } from "react-router";

/** Passes the router's `location` and `navigate` as props to class components, which cannot use router hooks. */
export function withRouteNavigation(Component) {
    return function WithRouteNavigation(props) {
        const location = useLocation();
        const navigate = useNavigate();
        return <Component {...props} location={location} navigate={navigate} />;
    };
}
