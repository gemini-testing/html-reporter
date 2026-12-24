import {Picture, ListCheck} from '@gravity-ui/icons';
import {ThemeProvider, Toaster, ToasterComponent, ToasterProvider} from '@gravity-ui/uikit';
import '@gravity-ui/uikit/styles/fonts.css';
import '@gravity-ui/uikit/styles/styles.css';
import React, {ReactNode, StrictMode} from 'react';
import useLocalStorage from '@/static/hooks/useLocalStorage';
import {LocalStorageKey, Theme} from '@/constants/local-storage';
import {Provider} from 'react-redux';
import {HashRouter, Navigate, Route, Routes} from 'react-router-dom';

import {LoadingBar} from '@/static/new-ui/components/LoadingBar';
import {GuiniToolbarOverlay} from '@/static/new-ui/components/GuiniToolbarOverlay';
import {AutoRun} from '@/static/new-ui/components/AutoRun';
import {QueuedTestRunNotification} from '@/static/new-ui/components/QueuedTestRunNotification';
import {MainLayout} from '../components/MainLayout';
import {SuitesPage} from '../features/suites/components/SuitesPage';
import {VisualChecksPage} from '../features/visual-checks/components/VisualChecksPage';
import '../../new-ui.css';
import store from '../../modules/store';
import {CustomScripts} from '@/static/new-ui/components/CustomScripts';
import {State} from '@/static/new-ui/types/store';
import {AnalyticsProvider} from '@/static/new-ui/providers/analytics';
import {MetrikaScript} from '@/static/new-ui/components/MetrikaScript';
import {ErrorHandler} from '../features/error-handling/components/ErrorHandling';
import FaviconChanger from '../../components/favicon-changer';
import {PathNames} from '@/constants';

const toaster = new Toaster();

const pages = [
    {
        title: 'Suites',
        url: PathNames.suites,
        icon: ListCheck,
        element: <SuitesPage/>,
        children: [<Route key={'suite'} path='/suites/:hash?/:browser?/:attempt?/:stateName?' element={<SuitesPage/>} />]
    },
    {
        title: 'Visual Checks',
        url: PathNames.visualChecks,
        icon: Picture,
        element: <VisualChecksPage/>,
        children: [<Route key={'image'} path='/visual-checks/:hash?/:browser?/:attempt?/:stateName?' element={<VisualChecksPage/>} />]
    }
];

export function App(): ReactNode {
    const customScripts = (store.getState() as State).config.customScripts;
    const [theme] = useLocalStorage(LocalStorageKey.Theme, Theme.Light);

    return <StrictMode>
        <ErrorHandler.Boundary fallback={<ErrorHandler.FallbackAppCrash />}>
            <CustomScripts scripts={customScripts} />
            <ThemeProvider theme={theme} rootClassName="app">
                <ToasterProvider toaster={toaster}>
                    <Provider store={store}>
                        <MetrikaScript/>
                        <FaviconChanger />
                        <AutoRun />
                        <QueuedTestRunNotification />
                        <AnalyticsProvider>
                            {/* Preserve v6 navigation timing while URL selection is synchronized through Redux. */}
                            <HashRouter useTransitions={false}>
                                <ErrorHandler.Boundary fallback={<ErrorHandler.FallbackAppCrash />}>
                                    <MainLayout pages={pages}>
                                        <LoadingBar/>
                                        <Routes>
                                            <Route element={<Navigate to={PathNames.suites}/>} path={'/'}/>
                                            {pages.map(page => (
                                                <Route element={
                                                    <ErrorHandler.Boundary watchFor={[page.url]} fallback={<ErrorHandler.FallbackAppCrash />}>
                                                        { page.element}
                                                    </ErrorHandler.Boundary>
                                                } path={page.url} key={page.url}>
                                                    {page.children}
                                                </Route>
                                            ))}
                                        </Routes>
                                        <GuiniToolbarOverlay/>
                                    </MainLayout>
                                    <ToasterComponent />
                                </ErrorHandler.Boundary>
                            </HashRouter>
                        </AnalyticsProvider>
                    </Provider>
                </ToasterProvider>
            </ThemeProvider>
        </ErrorHandler.Boundary>
    </StrictMode>;
}
