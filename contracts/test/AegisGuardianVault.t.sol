// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "forge-std/Test.sol";
import "../src/AegisGuardianVault.sol";
import "../src/MockRiskToken.sol";

/// @dev Helper contract used to verify reentrancy protection on AegisGuardianVault.withdraw.
contract ReentrantWithdrawAttacker {
    AegisGuardianVault public immutable vault;
    uint256 public attackAmount;
    bool public attemptedReentry;
    bool public reentryReverted;

    constructor(AegisGuardianVault _vault) {
        vault = _vault;
    }

    function depositAndAttack(uint256 amount) external payable {
        attackAmount = amount;
        vault.deposit{value: msg.value}();
        vault.withdraw(amount);
    }

    receive() external payable {
        if (!attemptedReentry) {
            attemptedReentry = true;
            try vault.withdraw(attackAmount) {
                reentryReverted = false;
            } catch {
                reentryReverted = true;
            }
        }
    }
}

contract AegisGuardianVaultTest is Test {
    AegisGuardianVault internal vault;
    MockRiskToken internal token;

    address internal owner = address(this);
    address internal guardian = address(0xA11CE);
    address internal alice = address(0xB0B);
    address internal bob = address(0xCAFE);
    address payable internal safeTreasury = payable(address(0x5AFE));

    uint256 internal constant INITIAL_DAILY_LIMIT = 5 ether;
    uint256 internal constant INITIAL_TOKEN_SUPPLY = 1_000_000 * 1e18;

    function setUp() public {
        vault = new AegisGuardianVault(guardian, INITIAL_DAILY_LIMIT);
        token = new MockRiskToken(INITIAL_TOKEN_SUPPLY);

        vm.deal(alice, 50 ether);
        vm.deal(bob, 50 ether);
        vm.deal(guardian, 10 ether);
    }

    // -------------------------------------------------------------------------
    // Vault Deposit & Receive Tests
    // -------------------------------------------------------------------------
    function testDepositAndReceive() public {
        vm.startPrank(alice);
        vm.expectEmit(true, false, false, true);
        emit AegisGuardianVault.Deposited(alice, 2 ether, 2 ether);
        vault.deposit{value: 2 ether}();

        // Direct ETH transfer hits receive()
        (bool ok, ) = address(vault).call{value: 1.5 ether}("");
        assertTrue(ok);
        vm.stopPrank();

        assertEq(vault.balances(alice), 3.5 ether);
        assertEq(vault.getVaultBalance(), 3.5 ether);
    }

    function testDepositRevertsOnZeroAmount() public {
        vm.prank(alice);
        vm.expectRevert(AegisGuardianVault.ZeroAmount.selector);
        vault.deposit{value: 0}();
    }

    // -------------------------------------------------------------------------
    // Vault Withdraw & Daily Limit Tests
    // -------------------------------------------------------------------------
    function testWithdrawWithinDailyLimit() public {
        vm.startPrank(alice);
        vault.deposit{value: 4 ether}();

        uint256 balanceBefore = alice.balance;
        vm.expectEmit(true, false, false, true);
        emit AegisGuardianVault.Withdrawn(alice, 2.5 ether, 1.5 ether);
        vault.withdraw(2.5 ether);
        vm.stopPrank();

        assertEq(alice.balance, balanceBefore + 2.5 ether);
        assertEq(vault.balances(alice), 1.5 ether);
        assertEq(vault.withdrawnToday(), 2.5 ether);
        assertEq(vault.getRemainingDailyLimit(), 2.5 ether);
    }

    function testDailyLimitEnforcementAndWindowReset() public {
        vm.startPrank(alice);
        vault.deposit{value: 10 ether}();

        vault.withdraw(4 ether);
        assertEq(vault.getRemainingDailyLimit(), 1 ether);

        // Exceeding remaining 1 ether daily limit must revert
        vm.expectRevert(
            abi.encodeWithSelector(
                AegisGuardianVault.DailyLimitExceeded.selector,
                2 ether,
                1 ether
            )
        );
        vault.withdraw(2 ether);

        // Advance time by 1 day -> daily window resets
        vm.warp(block.timestamp + 1 days);
        assertEq(vault.getRemainingDailyLimit(), INITIAL_DAILY_LIMIT);

        vault.withdraw(3 ether);
        assertEq(vault.balances(alice), 3 ether);
        assertEq(vault.withdrawnToday(), 3 ether);
        vm.stopPrank();
    }

    function testWithdrawInsufficientBalanceReverts() public {
        vm.startPrank(alice);
        vault.deposit{value: 1 ether}();
        vm.expectRevert(
            abi.encodeWithSelector(
                AegisGuardianVault.InsufficientBalance.selector,
                2 ether,
                1 ether
            )
        );
        vault.withdraw(2 ether);
        vm.stopPrank();
    }

    // -------------------------------------------------------------------------
    // Guardian Pause, Unpause & Emergency Rescue Tests
    // -------------------------------------------------------------------------
    function testGuardianPauseBlocksDepositAndWithdraw() public {
        vm.prank(alice);
        vault.deposit{value: 3 ether}();

        vm.prank(guardian);
        vm.expectEmit(true, false, false, true);
        emit AegisGuardianVault.GuardianPaused(guardian, "Anomalous whale drain", block.timestamp);
        vault.pauseByGuardian("Anomalous whale drain");

        assertTrue(vault.paused());

        vm.prank(alice);
        vm.expectRevert(AegisGuardianVault.VaultIsPaused.selector);
        vault.deposit{value: 1 ether}();

        vm.prank(alice);
        vm.expectRevert(AegisGuardianVault.VaultIsPaused.selector);
        vault.withdraw(1 ether);
    }

    function testUnauthorizedCannotPauseOrUnpause() public {
        vm.prank(bob);
        vm.expectRevert(AegisGuardianVault.Unauthorized.selector);
        vault.pauseByGuardian("Malicious pause attempt");

        vm.prank(guardian);
        vault.pauseByGuardian("Legitimate guardian pause");

        // Guardian cannot unpause; only owner can unpause
        vm.prank(guardian);
        vm.expectRevert(AegisGuardianVault.Unauthorized.selector);
        vault.unpause();

        // Owner unpauses successfully
        vm.expectEmit(true, false, false, true);
        emit AegisGuardianVault.VaultUnpaused(owner, block.timestamp);
        vault.unpause();
        assertFalse(vault.paused());
    }

    function testEmergencyRescueWhenPaused() public {
        vm.prank(alice);
        vault.deposit{value: 6 ether}();

        // Cannot rescue while unpaused
        vm.prank(guardian);
        vm.expectRevert(AegisGuardianVault.VaultNotPaused.selector);
        vault.emergencyRescue(safeTreasury);

        // Pause first, then rescue
        vm.prank(guardian);
        vault.pauseByGuardian("Critical exploit containment");

        uint256 treasuryBefore = safeTreasury.balance;
        vm.prank(guardian);
        vm.expectEmit(true, true, false, true);
        emit AegisGuardianVault.EmergencyRescued(guardian, safeTreasury, 6 ether);
        vault.emergencyRescue(safeTreasury);

        assertEq(vault.getVaultBalance(), 0);
        assertEq(safeTreasury.balance, treasuryBefore + 6 ether);
    }

    // -------------------------------------------------------------------------
    // Admin, Flagging & Reentrancy Tests
    // -------------------------------------------------------------------------
    function testSetGuardianAndDailyLimit() public {
        vm.expectEmit(true, true, false, true);
        emit AegisGuardianVault.GuardianUpdated(guardian, bob);
        vault.setGuardian(bob);
        assertEq(vault.guardian(), bob);

        vm.expectEmit(false, false, false, true);
        emit AegisGuardianVault.DailyWithdrawLimitUpdated(INITIAL_DAILY_LIMIT, 10 ether);
        vault.setDailyWithdrawLimit(10 ether);
        assertEq(vault.dailyWithdrawLimit(), 10 ether);
    }

    function testFlagSuspiciousActivity() public {
        vm.prank(guardian);
        vm.expectEmit(true, true, false, true);
        emit AegisGuardianVault.SuspiciousActivityFlagged(
            guardian,
            bob,
            "FLASH_LOAN_ANOMALY",
            94,
            block.timestamp
        );
        vault.flagSuspiciousActivity(bob, "FLASH_LOAN_ANOMALY", 94);

        vm.prank(guardian);
        vm.expectRevert(
            abi.encodeWithSelector(AegisGuardianVault.InvalidSeverityScore.selector, 101)
        );
        vault.flagSuspiciousActivity(bob, "OUT_OF_RANGE", 101);
    }

    function testReentrancyGuardBlocksNestedWithdraw() public {
        ReentrantWithdrawAttacker attacker = new ReentrantWithdrawAttacker(vault);
        vm.deal(address(attacker), 5 ether);

        attacker.depositAndAttack{value: 2 ether}(1 ether);

        assertTrue(attacker.attemptedReentry());
        assertTrue(attacker.reentryReverted());
        assertEq(vault.balances(address(attacker)), 1 ether);
        assertEq(vault.getVaultBalance(), 1 ether);
    }

    // -------------------------------------------------------------------------
    // MockRiskToken Tests (Faucet, Unlimited Approval, Revoke, TransferFrom)
    // -------------------------------------------------------------------------
    function testMockRiskTokenFaucetAndMetadata() public {
        assertEq(token.name(), "AEGIS-TEST");
        assertEq(token.symbol(), "AGST");
        assertEq(token.decimals(), 18);
        assertEq(token.balanceOf(owner), INITIAL_TOKEN_SUPPLY);

        vm.prank(alice);
        token.faucet(1_000 * 1e18);

        assertEq(token.balanceOf(alice), 1_000 * 1e18);
        assertEq(token.totalSupply(), INITIAL_TOKEN_SUPPLY + 1_000 * 1e18);
    }

    function testMockRiskTokenUnlimitedApprovalAndRevoke() public {
        vm.startPrank(alice);
        token.faucet(5_000 * 1e18);

        // Grant unlimited approval (type(uint256).max)
        vm.expectEmit(true, true, false, true);
        emit MockRiskToken.Approval(alice, bob, type(uint256).max);
        token.approve(bob, type(uint256).max);
        assertEq(token.allowance(alice, bob), type(uint256).max);
        vm.stopPrank();

        // Spender can transferFrom without reducing max allowance
        vm.prank(bob);
        token.transferFrom(alice, bob, 500 * 1e18);
        assertEq(token.balanceOf(bob), 500 * 1e18);
        assertEq(token.allowance(alice, bob), type(uint256).max);

        // Owner revokes approval back to 0
        vm.prank(alice);
        vm.expectEmit(true, true, false, true);
        emit MockRiskToken.Approval(alice, bob, 0);
        token.revokeApproval(bob);
        assertEq(token.allowance(alice, bob), 0);

        // Subsequent transferFrom must revert
        vm.prank(bob);
        vm.expectRevert(
            abi.encodeWithSelector(
                MockRiskToken.InsufficientAllowance.selector,
                100 * 1e18,
                0
            )
        );
        token.transferFrom(alice, bob, 100 * 1e18);
    }
}
