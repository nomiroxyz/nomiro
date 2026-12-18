// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

struct MarketParams {
  address loanToken;
  address collateralToken;
  address oracle;
  address irm;
  uint256 lltv;
}

struct Authorization {
  address authorizer;
  address authorized;
  bool isAuthorized;
  uint256 nonce;
  uint256 deadline;
}

struct Signature {
  uint8 v;
  bytes32 r;
  bytes32 s;
}

/// @notice The part of Morpho Blue that NomiroFlows calls.
interface IMorpho {
  function DOMAIN_SEPARATOR() external view returns (bytes32);
  function position(bytes32 id, address user)
    external
    view
    returns (uint256 supplyShares, uint128 borrowShares, uint128 collateral);
  function market(bytes32 id)
    external
    view
    returns (
      uint128 totalSupplyAssets,
      uint128 totalSupplyShares,
      uint128 totalBorrowAssets,
      uint128 totalBorrowShares,
      uint128 lastUpdate,
      uint128 fee
    );
  function idToMarketParams(bytes32 id)
    external
    view
    returns (address loanToken, address collateralToken, address oracle, address irm, uint256 lltv);
  function isAuthorized(address authorizer, address authorized) external view returns (bool);
  function nonce(address authorizer) external view returns (uint256);
  function setAuthorizationWithSig(Authorization calldata authorization, Signature calldata signature) external;
  function supplyCollateral(MarketParams memory marketParams, uint256 assets, address onBehalf, bytes memory data)
    external;
  function withdrawCollateral(MarketParams memory marketParams, uint256 assets, address onBehalf, address receiver)
    external;
  function borrow(
    MarketParams memory marketParams,
    uint256 assets,
    uint256 shares,
    address onBehalf,
    address receiver
  ) external returns (uint256 assetsBorrowed, uint256 sharesBorrowed);
  function repay(
    MarketParams memory marketParams,
    uint256 assets,
    uint256 shares,
    address onBehalf,
    bytes memory data
  ) external returns (uint256 assetsRepaid, uint256 sharesRepaid);
}

interface IOracle {
  function price() external view returns (uint256);
}

interface IOracleFactory {
  function isMorphoChainlinkOracleV2(address target) external view returns (bool);
}
