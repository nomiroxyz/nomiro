// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@oz/token/ERC20/IERC20.sol";
import {NomiroFeeRouter} from "../src/NomiroFeeRouter.sol";
import {TestToken} from "./mocks/Mocks.sol";

contract NomiroFeeRouterTest is Test {
  TestToken internal usdg = new TestToken("USDG", 6);
  TestToken internal nom = new TestToken("NOMIRO", 18);
  address internal treasury = makeAddr("treasury");
  address internal lock = makeAddr("timelock");
  address internal taker = makeAddr("taker");
  NomiroFeeRouter internal r;

  function setUp() public {
    r = new NomiroFeeRouter(IERC20(address(usdg)), treasury, lock);
    nom.mint(taker, 1e36);
    vm.prank(taker);
    nom.approve(address(r), type(uint256).max);
  }

  function _live(uint256 rate) internal {
    vm.prank(lock);
    r.setToken(IERC20(address(nom)), rate);
  }

  function test_beforeTokenTheBurnHalfWaits() public {
    usdg.mint(address(r), 100e6);
    r.split();
    assertEq(usdg.balanceOf(treasury), 50e6);
    assertEq(r.burnPot(), 50e6);
    r.split();
    assertEq(usdg.balanceOf(treasury), 50e6, "no second split of the same money");
    vm.prank(taker);
    vm.expectRevert(NomiroFeeRouter.TokenNotSet.selector);
    r.burn(type(uint256).max);
  }

  function test_tokenIsSetOnceByTimelock() public {
    vm.expectRevert(NomiroFeeRouter.OnlyTimelock.selector);
    r.setToken(IERC20(address(nom)), 1e18);
    vm.startPrank(lock);
    vm.expectRevert(NomiroFeeRouter.BadRate.selector);
    r.setToken(IERC20(address(nom)), 0);
    vm.expectRevert(NomiroFeeRouter.ZeroAddress.selector);
    r.setToken(IERC20(address(usdg)), 1e18);
    r.setToken(IERC20(address(nom)), 1e18);
    vm.expectRevert(NomiroFeeRouter.TokenAlreadySet.selector);
    r.setToken(IERC20(address(nom)), 1e18);
    vm.stopPrank();
  }

  function test_burnSendsTokenToBurnAddress() public {
    _live(1000e18);
    usdg.mint(address(r), 100e6);
    r.split(); // the lot goes on sale here
    vm.warp(block.timestamp + 6 hours);
    assertEq(r.rate(), 500e18);
    vm.startPrank(taker);
    vm.expectRevert(abi.encodeWithSelector(NomiroFeeRouter.AskedMore.selector, 25_000e18));
    r.burn(25_000e18 - 1);
    r.burn(25_000e18);
    vm.stopPrank();
    assertEq(nom.balanceOf(r.BURN()), 25_000e18);
    assertEq(usdg.balanceOf(taker), 50e6);
    assertEq(r.burnPot(), 0);
    assertEq(r.rate(), 1000e18, "doubles for the next lot");
  }

  function test_dustCannotPushThePrice() public {
    _live(1e18);
    usdg.mint(address(r), 40e6);
    vm.prank(taker);
    vm.expectRevert(NomiroFeeRouter.LotTooSmall.selector);
    r.burn(type(uint256).max);
  }

  function test_tokenThatBurnsShortIsRefused() public {
    _live(1e18);
    usdg.mint(address(r), 100e6);
    nom.setTransferFee(100);
    vm.prank(taker);
    vm.expectRevert(NomiroFeeRouter.BurnShort.selector);
    r.burn(type(uint256).max);
  }

  function testFuzz_rateOnlyFalls(uint128 start, uint32 a, uint32 b) public {
    vm.assume(start > 0);
    usdg.mint(address(r), 100e6);
    _live(start);
    (a, b) = a < b ? (a, b) : (b, a);
    uint256 t = block.timestamp;
    vm.warp(t + a);
    uint256 first = r.rate();
    vm.warp(t + b);
    assertLe(r.rate(), first);
    assertGe(r.rate(), 1);
  }

  function testFuzz_splitConservesMoney(uint96 x, uint96 y) public {
    usdg.mint(address(r), x);
    r.split();
    usdg.mint(address(r), y);
    r.split();
    assertEq(usdg.balanceOf(treasury) + usdg.balanceOf(address(r)), uint256(x) + y);
    assertGe(usdg.balanceOf(address(r)), r.burnPot());
  }

  // ------------------------------------------------ the clock runs only while a lot is for sale

  function _burn() internal returns (uint256 tokenIn) {
    vm.prank(taker);
    (, tokenIn) = r.burn(type(uint256).max);
  }

  function test_longIdleBeforeTheFirstLotKeepsThePrice() public {
    _live(1000e18);
    vm.warp(vm.getBlockTimestamp() + 400 days);
    assertEq(r.rate(), 1000e18);
    usdg.mint(address(r), 100e6);
    assertEq(_burn(), 50_000e18);
  }

  function test_smallPotDoesNotStartTheClock() public {
    _live(1000e18);
    usdg.mint(address(r), 49e6); // 24.5 USDG for the burn half
    r.split();
    assertEq(r.startedAt(), 0);
    vm.warp(vm.getBlockTimestamp() + 90 days);
    usdg.mint(address(r), 1e6);
    r.split();
    assertEq(r.startedAt(), vm.getBlockTimestamp());
    assertEq(r.rate(), 1000e18);
  }

  function test_setTokenWithAFullPotStartsAtTheStartingPrice() public {
    usdg.mint(address(r), 1000e6); // not split yet
    vm.warp(vm.getBlockTimestamp() + 300 days);
    _live(1000e18);
    assertEq(r.startedAt(), vm.getBlockTimestamp());
    assertEq(r.burnPot(), 500e6);
    assertEq(r.rate(), 1000e18);
    vm.warp(vm.getBlockTimestamp() + 6 hours);
    assertEq(r.rate(), 500e18);
  }

  function test_waitBetweenLotsDoesNotCheapenTheNext() public {
    usdg.mint(address(r), 100e6);
    _live(1000e18);
    _burn();
    assertEq(r.startedAt(), 0);
    vm.warp(vm.getBlockTimestamp() + 200 days);
    assertEq(r.rate(), 2000e18);
    usdg.mint(address(r), 100e6);
    assertEq(_burn(), 100_000e18);
  }

  function test_oneCheapSaleLowersTheNextStartToAQuarterAtMost() public {
    usdg.mint(address(r), 100e6);
    _live(1000e18);
    vm.warp(vm.getBlockTimestamp() + 30 days); // a lot nobody wanted for a month
    assertLt(_burn(), 1e12);
    assertEq(r.rate(), 250e18);
  }

  function testFuzz_nextStartIsBounded(uint128 start, uint32 wait) public {
    start = uint128(bound(start, 4, type(uint128).max));
    usdg.mint(address(r), 100e6);
    _live(start);
    nom.mint(taker, uint256(start) * 100);
    vm.warp(vm.getBlockTimestamp() + wait);
    _burn();
    assertGe(r.startRate(), start / 4);
    assertLe(r.startRate(), uint256(start) * 2);
  }
}
