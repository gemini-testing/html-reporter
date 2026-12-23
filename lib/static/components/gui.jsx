import React, {Component, Fragment} from 'react';
import {connect} from 'react-redux';
import PropTypes from 'prop-types';
import NotificationsSystem, {wyboTheme} from 'reapop';
import {bindActionCreators} from 'redux';

import {ROOT} from '../../constants/extension-points';
import * as actions from '../modules/actions';
import Loading from './loading';
import StickyHeader from './sticky-header/gui';
import ModalContainer from '../containers/modal';
import MainTree from './main-tree';
import {CustomScripts} from '../new-ui/components/CustomScripts';
import FaviconChanger from './favicon-changer';
import ExtensionPoint from './extension-point';
import BottomProgressBar from './bottom-progress-bar';
import {MetrikaScript} from '@/static/new-ui/components/MetrikaScript';

class Gui extends Component {
    static propTypes = {
        // from store
        loading: PropTypes.shape({
            active: PropTypes.bool,
            content: PropTypes.string
        }).isRequired,
        customScripts: PropTypes.array,
        notifications: PropTypes.array,
        actions: PropTypes.object.isRequired,
        allRootSuiteIds: PropTypes.array.isRequired
    };

    componentDidMount() {
        this._eventSource = new EventSource('/events');
        this.props.actions.thunkInitGuiReport({eventSource: this._eventSource});
    }

    componentWillUnmount() {
        this._eventSource.close();
        this.props.actions.finGuiReport();
    }

    render() {
        const {allRootSuiteIds, loading, customScripts, notifications, actions} = this.props;
        const notificationElem = <NotificationsSystem theme={wyboTheme} notifications={notifications} dismissNotification={actions.dismissNotification} />;

        if (!allRootSuiteIds.length) {
            return (
                <Fragment>
                    {notificationElem}
                    <Loading active={true} />
                </Fragment>
            );
        }

        return (
            <Fragment>
                <ExtensionPoint name={ROOT}>
                    <CustomScripts scripts={customScripts}/>
                    <MetrikaScript />
                    {notificationElem}
                    <FaviconChanger />
                    <StickyHeader />
                    <main className="container">
                        <MainTree />
                    </main>
                    <Loading active={loading.active} content={loading.content} />
                    <ModalContainer />
                    <BottomProgressBar />
                </ExtensionPoint>
            </Fragment>
        );
    }
}

export default connect(
    ({tree, loading, config: {customScripts}, notifications}) => ({
        allRootSuiteIds: tree.suites.allRootIds,
        loading,
        customScripts,
        notifications
    }),
    (dispatch) => ({actions: bindActionCreators(actions, dispatch)})
)(Gui);
