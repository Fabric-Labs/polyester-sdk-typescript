import type {
    DepositWithdrawConfig,
    ZipperAssetChainVariant,
    ZipperAssetConfig,
    ZipperChainConfig,
    ZipperChainContractConfig,
} from "../shared/catalog-config.js";

/** Known stable contract names plus a string escape hatch for new contracts. */
export type ZipperContractName =
    | "fundingAccount"
    | "guardRegistry"
    | "tradingGateway"
    | (string & {});

export type {
    DepositWithdrawConfig,
    ZipperAssetConfig,
    ZipperChainConfig,
    ZipperChainContractConfig,
};

export type ZipperEnrichedAssetChain = ZipperChainConfig & {
    zippedAssetId: ZipperAssetChainVariant["zippedAssetId"];
    isNativeAsset: ZipperAssetChainVariant["isNativeAsset"];
    networkFee?: ZipperAssetChainVariant["networkFee"];
    networkFeeTsSec?: ZipperAssetChainVariant["networkFeeTsSec"];
    depositMinAmount?: ZipperAssetChainVariant["depositMinAmount"];
    withdrawMinAmount?: ZipperAssetChainVariant["withdrawMinAmount"];
    supply?: ZipperAssetChainVariant["supply"];
    supplyStatus?: ZipperAssetChainVariant["supplyStatus"];
    supplyObservedAt?: ZipperAssetChainVariant["supplyObservedAt"];
    depositStatus?: ZipperAssetChainVariant["depositStatus"];
    withdrawalStatus?: ZipperAssetChainVariant["withdrawalStatus"];
    sourceToken: ZipperAssetChainVariant["sourceToken"];
    zToken: ZipperAssetChainVariant["zToken"];
    groupId?: ZipperAssetChainVariant["groupId"];
};

export type ZipperEnrichedAssetConfig = Omit<ZipperAssetConfig, "variants"> & {
    chains: ZipperEnrichedAssetChain[];
};

export interface ZipperCatalogData {
    readonly chains: readonly ZipperChainConfig[];
    readonly assets: readonly ZipperEnrichedAssetConfig[];
    readonly contracts: readonly ZipperChainContractConfig[];
    readonly tsMs?: number;
}

export type ZipperCatalogSeed =
    | DepositWithdrawConfig
    | {
          readonly chains: readonly ZipperChainConfig[];
          readonly assets: readonly (ZipperAssetConfig | ZipperEnrichedAssetConfig)[];
          readonly contracts?: readonly ZipperChainContractConfig[];
          readonly tsMs?: number;
      };

function isEnrichedZipperAsset(
    asset: ZipperAssetConfig | ZipperEnrichedAssetConfig,
): asset is ZipperEnrichedAssetConfig {
    return "chains" in asset;
}

/**
 * Adds derived display metadata to Zipper asset records.
 */
export function enrichZipperAssets(
    assets: readonly (ZipperAssetConfig | ZipperEnrichedAssetConfig)[],
    chains: readonly ZipperChainConfig[],
): readonly ZipperEnrichedAssetConfig[] {
    const chainById = new Map(chains.map((chain) => [chain.chainId, chain]));
    const enrichedAssets: ZipperEnrichedAssetConfig[] = [];

    for (const asset of assets) {
        if (isEnrichedZipperAsset(asset)) {
            enrichedAssets.push(asset);
            continue;
        }

        const { variants, ...rest } = asset;
        const enrichedChains: ZipperEnrichedAssetChain[] = [];

        for (const variant of variants) {
            const chain = chainById.get(variant.chainId);
            if (!chain) {
                throw new Error(
                    `[catalog] zipper asset ${asset.asset} references unknown chainId: ${variant.chainId}`,
                );
            }

            enrichedChains.push({
                ...chain,
                ...variant,
            });
        }

        enrichedAssets.push({
            ...rest,
            chains: enrichedChains,
        });
    }

    return enrichedAssets;
}

export function buildZipperCatalogData(seed: ZipperCatalogSeed): ZipperCatalogData {
    const chains = [...seed.chains];
    const assets = enrichZipperAssets(seed.assets, chains);
    return Object.freeze({
        chains: Object.freeze(chains),
        assets: Object.freeze([...assets]),
        contracts: Object.freeze([...(seed.contracts ?? [])]),
        tsMs: seed.tsMs,
    });
}
