import { t } from '../i18n';
export function businessFailureMessage(message: string): string {
  const text = message.toLowerCase();
  if (text.includes('not visible on screen')) {
    return t('ui.runtime.failureMessageTs.theControlToBeOperatedOnIsCurrently');
  }
  if (text.includes('control not found')) {
    return t('ui.runtime.failureMessageTs.theContentYouWantToOperateOnCannot');
  }
  if (text.includes('0 window/s found') || text.includes('window not found')) {
    return t('ui.runtime.failureMessageTs.targetWindowNotFoundItMayNotBe');
  }
  if (text.includes('path not found')) {
    return t('ui.runtime.failureMessageTs.theFileOrFolderYouWantToOpen');
  }
  if (text.includes('session is locked') || text.includes('session locked')) {
    return t('ui.runtime.failureMessageTs.theWindowsSessionIsLockedOrDisconnectedPlease');
  }
  if (text.includes('invalid workflow')) {
    return t('ui.runtime.failureMessageTs.theProcessConfigurationIsIncorrectPleaseCheckThe');
  }
  if (text.includes('desktop port is not configured')) {
    return t('ui.runtime.failureMessageTs.theLocalDesktopExecutorIsNotRunningPlease');
  }
  return t('ui.runtime.failureMessageTs.localExecutorFailedToRunPleaseTryAgain');
}
