import { Heading, Paragraph } from '../../../components/Typography';
import { ErrorBoundary } from '../../../components/ErrorBoundary';
import Button from '../../../components/UI/Button';
import { uninstallWaterfall } from '../../../lib/api';
import {
  faArrowUp,
  faCheck,
  faCircleInfo,
  faLinkSlash,
  faLock,
  faSpinner,
  faTrash,
  faTriangleExclamation,
  faUpload,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useState } from 'react';
import { useWaterfallInstall } from '../hooks/useWaterfallInstall';
import { usePendingPublish } from '../hooks/useWaterfallUpdate';
import { useWebflow } from '../../../context/webflowContext';
import Changelog from '../components/Changelog';
import ConfirmPanel from '../../../components/UI/ConfirmPanel';

export default function SetupView() {
  const {
    isAuthorized,
    isCodeInstalled,
    checkAuthStatus,
    isInstalling,
    isWaitingForAuth,
    install,
    update,
    isUpdateConfirmOpen,
    confirmUpdate,
    cancelUpdate,
    authorizeAndInstall,
    cancelAuthorize,
  } = useWaterfallInstall();

  const { installedVersion, latestVersion, updateKind } = useWebflow();
  const pendingPublish = usePendingPublish();

  const [isUninstalling, setIsUninstalling] = useState(false);
  const [pendingAction, setPendingAction] = useState<'uninstall' | 'disconnect' | null>(null);

  const hasUpdate = Boolean(isCodeInstalled) && updateKind !== null && updateKind !== 'none';
  const isConfirming = pendingAction !== null || isUpdateConfirmOpen;

  async function handleUninstall() {
    setPendingAction(null);
    setIsUninstalling(true);
    try {
      const result = await uninstallWaterfall();
      await webflow.notify({
        type: 'Success',
        message: `${result.message} (${result.scriptsRemoved} script(s) removed)`,
      });
      await checkAuthStatus();
    } catch (err) {
      await webflow.notify({ type: 'Error', message: (err as Error).message });
    } finally {
      setIsUninstalling(false);
    }
  }

  // Deletes the authorization stored for this site when Waterfall isn't installed (the uninstall
  // endpoint also removes any scripts it finds, so it's safe to reuse here)
  async function handleDisconnect() {
    setPendingAction(null);
    setIsUninstalling(true);
    try {
      await uninstallWaterfall();
      await webflow.notify({ type: 'Success', message: 'Wellspring was disconnected from this site.' });
      await checkAuthStatus();
    } catch (err) {
      await webflow.notify({ type: 'Error', message: (err as Error).message });
    } finally {
      setIsUninstalling(false);
    }
  }

  async function cancelPendingAction() {
    const cancelled = pendingAction;
    setPendingAction(null);
    if (!cancelled) return;
    await webflow.notify({
      type: 'Info',
      message:
        cancelled === 'uninstall'
          ? 'Uninstall cancelled. Waterfall is still installed on this site.'
          : 'Disconnect cancelled. Wellspring is still authorized for this site.',
    });
  }

  return (
    <ErrorBoundary>
      <div className="p-3 flex flex-col gap-5 w-full min-w-0 shrink-0 overflow-x-hidden">
        <div className="bg-background2 px-2 py-1 rounded-lg flex flex-row justify-between items-center">
          <div className="flex flex-row gap-2">
            <Heading level={4} className="">
              Install
            </Heading>
            {isAuthorized === null ? (
              <div className="flex items-center gap-2 text-sm text-text2 bg-background5 p-3 rounded">
                <FontAwesomeIcon icon={faSpinner} className="animate-spin" />
                Checking Authorization...
              </div>
            ) : !isAuthorized || !isCodeInstalled ? (
              <div className="flex items-center gap-2 text-sm text-red-400 bg-background5 p-3 rounded">
                <FontAwesomeIcon icon={faCircleInfo} />
                Complete Setup
              </div>
            ) : updateKind === 'breaking' ? (
              <div className="flex items-center gap-2 text-sm text-red-400 bg-background5 p-3 rounded">
                <FontAwesomeIcon icon={faTriangleExclamation} />
                Update needs review
              </div>
            ) : updateKind === 'routine' ? (
              <div className="flex items-center gap-2 text-sm text-primary bg-background5 p-3 rounded">
                <FontAwesomeIcon icon={faArrowUp} />
                Update available
              </div>
            ) : pendingPublish ? (
              <div className="flex items-center gap-2 text-sm text-primary bg-background5 p-3 rounded">
                <FontAwesomeIcon icon={faUpload} />
                Publish to go live
              </div>
            ) : (
              <div className="flex items-center gap-2 text-sm text-green-600 bg-background5 p-3 rounded">
                <FontAwesomeIcon icon={faCheck} />
                Connected{installedVersion ? ` · ${installedVersion}` : ''}
              </div>
            )}
          </div>

          {isAuthorized === null ? null : !isAuthorized ? (
            <div className="flex flex-row gap-2">
              {isWaitingForAuth && (
                <Button onClick={cancelAuthorize} size="sm">
                  Cancel
                </Button>
              )}
              <Button onClick={authorizeAndInstall} icon={faLock} size="sm" disabled={isInstalling}>
                {isWaitingForAuth ? 'Waiting for authorization...' : isInstalling ? 'Installing...' : 'Install'}
              </Button>
            </div>
          ) : !isCodeInstalled ? (
            <div className="flex flex-row gap-2">
              {!isInstalling && (
                <Button
                  onClick={() => setPendingAction('disconnect')}
                  icon={faLinkSlash}
                  size="sm"
                  disabled={isUninstalling || isConfirming}
                >
                  {isUninstalling ? 'Disconnecting...' : 'Disconnect'}
                </Button>
              )}
              <Button onClick={install} size="sm" disabled={isInstalling || isUninstalling || isConfirming}>
                {isInstalling ? 'Installing...' : 'Install Code'}
              </Button>
            </div>
          ) : (
            <div className="flex flex-row gap-2">
              {hasUpdate && (
                <Button
                  onClick={update}
                  icon={faArrowUp}
                  size="sm"
                  color="primary"
                  disabled={isInstalling || isUninstalling || isConfirming}
                  tooltip={latestVersion ? `Update to ${latestVersion}` : undefined}
                >
                  {isInstalling ? 'Updating...' : 'Update'}
                </Button>
              )}
              <Button
                onClick={() => setPendingAction('uninstall')}
                icon={faTrash}
                size="sm"
                disabled={isUninstalling || isInstalling || isConfirming}
                tooltipAlign="end"
              >
                {isUninstalling ? 'Uninstalling...' : 'Uninstall'}
              </Button>
            </div>
          )}
        </div>

        {isUpdateConfirmOpen && (
          <ConfirmPanel
            title={`Update Waterfall from ${installedVersion} to ${latestVersion}?`}
            confirmLabel="Update"
            confirmIcon={faArrowUp}
            onConfirm={confirmUpdate}
            onCancel={cancelUpdate}
            busy={isInstalling}
          >
            This update contains breaking changes. Attribute names changed, and Waterfall ignores names it no longer
            recognises, so sliders built on the older version will fall back to their default settings until their
            attributes are updated. The changelog below lists what changed. Publish your site afterwards to make the
            update live.
          </ConfirmPanel>
        )}

        {pendingAction === 'uninstall' && (
          <ConfirmPanel
            title="Uninstall Waterfall?"
            confirmLabel="Uninstall"
            confirmIcon={faTrash}
            onConfirm={handleUninstall}
            onCancel={cancelPendingAction}
            busy={isUninstalling}
          >
            This removes every Waterfall script from your site and its pages. Publish your site afterwards to remove
            them from the live site. Your sliders and their attributes stay on the canvas, but they will not run until
            Waterfall is installed again.
          </ConfirmPanel>
        )}

        {pendingAction === 'disconnect' && (
          <ConfirmPanel
            title="Disconnect Wellspring from this site?"
            confirmLabel="Disconnect"
            confirmIcon={faLinkSlash}
            onConfirm={handleDisconnect}
            onCancel={cancelPendingAction}
            busy={isUninstalling}
          >
            This deletes the authorization Wellspring stored for this site. To remove Wellspring&rsquo;s access
            completely, also uninstall the App from your Webflow site settings.
          </ConfirmPanel>
        )}

        {isAuthorized === false && (
          <Paragraph size="sm" className="text-text2 mt-3">
            Removed Wellspring's access to this site earlier? The Waterfall script may still be on your published site,
            and Wellspring can't remove it without access. Click Install to reconnect: if the script is still there,
            Wellspring won't add it again and will show an Uninstall button instead. Uninstall, then publish your site
            to remove it.
          </Paragraph>
        )}

        {updateKind === 'breaking' && (
          <Paragraph size="sm" className="text-text2 mt-3">
            This site runs Waterfall {installedVersion}, and {latestVersion} contains breaking changes. Waterfall
            ignores attribute names it no longer recognises, so sliders built on the older version keep working but fall
            back to their default settings until their attributes are updated. The changelog below marks what changed —
            review it before updating.
          </Paragraph>
        )}

        {updateKind === 'routine' && (
          <Paragraph size="sm" className="text-text2 mt-3">
            Waterfall {latestVersion} is available. The changelog below lists what changed since {installedVersion}.
            Updating replaces the script on your site; publish afterwards to make it live.
          </Paragraph>
        )}

        {updateKind === 'none' && pendingPublish && (
          <Paragraph size="sm" className="text-text2 mt-3">
            Waterfall {pendingPublish} is on this site but hasn't gone live yet. Publish your site to make it live.
          </Paragraph>
        )}

        <Heading level={4} className="mb-3">
          Changelog
        </Heading>
        <Changelog installedVersion={installedVersion} />
      </div>
    </ErrorBoundary>
  );
}
