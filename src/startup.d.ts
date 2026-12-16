interface TeaShopStartup {
  sdkLoaded(): void
  sdkFailed(): void
  sdkReadyFailed(): void
  whenSdkSettled(callback: () => void): void
  modules(): void
  rendering(): boolean
  mounted(): void
  moduleFailed(): void
  reactFailed(): void
}
interface Window { TeaShopStartup: TeaShopStartup }
