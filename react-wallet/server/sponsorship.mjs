// Only display known setup instructions, never arbitrary upstream error text.
export function sponsorshipSetupError(error, network) {
  const messages = {
    SPONSOR_UNAVAILABLE: `Managed sponsorship is not enabled or available for this project on ${network}. Ask SocketFi to check the project's sponsorship policy and managed paymaster. Changing the RP ID or asset list will not enable sponsorship.`,
    SPONSOR_UNFUNDED: `The managed paymaster needs funding on ${network}. Check its funding in the developer console.`,
    UNAUTHORIZED: 'Project credentials were rejected. Copy the Client ID and current Client secret from the same console project into your server .env.',
    CREDENTIALS_UNAVAILABLE: 'SocketFi project authentication is temporarily unavailable. Retry after the service is restored.',
    NETWORK_NOT_ENABLED: `This project is not enabled on ${network}. Check its network configuration in the developer console.`,
    OUTCOME_UNKNOWN: 'The SocketFi API request could not be confirmed. Check connectivity and, for MODE=dev, the local API and trusted certificate configuration. Do not disable TLS verification.',
    INVALID_RESPONSE: 'The SocketFi API returned an incompatible sponsorship response. Check that the API and published SDK versions support sponsored assets.',
    ASSET_POLICY_CHANGED: 'Another process updated this project’s sponsored assets. Verify the intended asset list, then restart the application.',
  };
  const known = Object.hasOwn(messages, error?.code);
  return new Error(known
    ? `Sponsorship setup failed (${error.code}). ${messages[error.code]}`
    : 'Sponsorship setup failed. Check API availability, project access and sponsor configuration.');
}

export async function synchronizeSponsoredAssets({ direct, config, assetCatalog, env }) {
  if (!direct || direct.sponsor) return;
  try {
    const restricted = Boolean(env.SUPPORTED_ASSETS_FILE?.trim() || env.SUPPORTED_ASSETS_JSON?.trim());
    await direct.tenants.configureSponsoredAssets(config.network, restricted
      ? { mode: 'restricted', contracts: assetCatalog.map(asset => asset.contract) }
      : { mode: 'open' });
  } catch (error) {
    throw sponsorshipSetupError(error, config.network);
  }
}
