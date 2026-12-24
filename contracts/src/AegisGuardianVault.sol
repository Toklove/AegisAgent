// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title AegisGuardianVault
/// @notice Autonomous-guardian-protected ETH vault with daily withdrawal limits,
///         emergency pause/rescue controls, and on-chain suspicious activity flagging.
/// @dev Zero external dependencies so it compiles standalone via py-solc-x or Foundry.
contract AegisGuardianVault {
    // -------------------------------------------------------------------------
    // Custom Errors
    // -------------------------------------------------------------------------
    error Unauthorized();
    error ZeroAddress();
    error ZeroAmount();
    error VaultIsPaused();
    error VaultNotPaused();
    error InsufficientBalance(uint256 requested, uint256 available);
    error DailyLimitExceeded(uint256 requested, uint256 remaining);
    error ReentrancyDetected();
    error TransferFailed();
    error InvalidSeverityScore(uint256 score);

    // -------------------------------------------------------------------------
    // State Variables
    // -------------------------------------------------------------------------
    address public owner;
    address public guardian;
    bool public paused;
    uint256 public dailyWithdrawLimit;
    uint256 public withdrawnToday;
    uint256 public lastResetTimestamp;
    mapping(address => uint256) public balances;

    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED = 2;
    uint256 private _reentrancyStatus;

    // -------------------------------------------------------------------------
    // Events
    // -------------------------------------------------------------------------
    event Deposited(address indexed sender, uint256 amount, uint256 newBalance);
    event Withdrawn(address indexed recipient, uint256 amount, uint256 remainingBalance);
    event GuardianUpdated(address indexed previousGuardian, address indexed newGuardian);
    event DailyWithdrawLimitUpdated(uint256 previousLimit, uint256 newLimit);
    event GuardianPaused(address indexed caller, string reason, uint256 timestamp);
    event VaultUnpaused(address indexed caller, uint256 timestamp);
    event EmergencyRescued(address indexed caller, address indexed recipient, uint256 amount);
    event SuspiciousActivityFlagged(
        address indexed reporter,
        address indexed actor,
        string category,
        uint256 severityScore,
        uint256 timestamp
    );

    // -------------------------------------------------------------------------
    // Modifiers
    // -------------------------------------------------------------------------
    modifier onlyOwner() {
        if (msg.sender != owner) revert Unauthorized();
        _;
    }

    modifier onlyOwnerOrGuardian() {
        if (msg.sender != owner && msg.sender != guardian) revert Unauthorized();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert VaultIsPaused();
        _;
    }

    modifier whenPaused() {
        if (!paused) revert VaultNotPaused();
        _;
    }

    modifier nonReentrant() {
        if (_reentrancyStatus == _ENTERED) revert ReentrancyDetected();
        _reentrancyStatus = _ENTERED;
        _;
        _reentrancyStatus = _NOT_ENTERED;
    }

    // -------------------------------------------------------------------------
    // Constructor
    // -------------------------------------------------------------------------
    /// @param initialGuardian Address of the AegisAgent guardian relayer.
    /// @param initialDailyLimit Maximum cumulative ETH withdrawable per 24h window (in wei).
    constructor(address initialGuardian, uint256 initialDailyLimit) {
        if (initialGuardian == address(0)) revert ZeroAddress();

        owner = msg.sender;
        guardian = initialGuardian;
        dailyWithdrawLimit = initialDailyLimit;
        lastResetTimestamp = block.timestamp;
        _reentrancyStatus = _NOT_ENTERED;

        emit GuardianUpdated(address(0), initialGuardian);
        emit DailyWithdrawLimitUpdated(0, initialDailyLimit);
    }

    // -------------------------------------------------------------------------
    // Vault Operations
    // -------------------------------------------------------------------------
    /// @notice Deposit ETH into the vault and credit the caller's balance.
    function deposit() external payable whenNotPaused nonReentrant {
        _deposit(msg.sender, msg.value);
    }

    /// @notice Withdraw ETH up to the caller's deposited balance and global daily limit.
    /// @param amount Amount of ETH (in wei) to withdraw.
    function withdraw(uint256 amount) external whenNotPaused nonReentrant {
        if (amount == 0) revert ZeroAmount();

        uint256 userBalance = balances[msg.sender];
        if (userBalance < amount) {
            revert InsufficientBalance(amount, userBalance);
        }

        _refreshDailyWindow();

        uint256 remainingLimit =
            dailyWithdrawLimit > withdrawnToday ? dailyWithdrawLimit - withdrawnToday : 0;
        if (amount > remainingLimit) {
            revert DailyLimitExceeded(amount, remainingLimit);
        }

        balances[msg.sender] = userBalance - amount;
        withdrawnToday += amount;

        (bool success, ) = payable(msg.sender).call{value: amount}("");
        if (!success) revert TransferFailed();

        emit Withdrawn(msg.sender, amount, balances[msg.sender]);
    }

    // -------------------------------------------------------------------------
    // Guardian & Admin Controls
    // -------------------------------------------------------------------------
    /// @notice Rotate the AegisAgent guardian address (owner only).
    function setGuardian(address newGuardian) external onlyOwner {
        if (newGuardian == address(0)) revert ZeroAddress();
        address previousGuardian = guardian;
        guardian = newGuardian;
        emit GuardianUpdated(previousGuardian, newGuardian);
    }

    /// @notice Update the 24-hour cumulative withdrawal guardrail limit (owner only).
    function setDailyWithdrawLimit(uint256 newLimit) external onlyOwner {
        uint256 previousLimit = dailyWithdrawLimit;
        dailyWithdrawLimit = newLimit;
        emit DailyWithdrawLimitUpdated(previousLimit, newLimit);
    }

    /// @notice Pause deposits and withdrawals in response to detected on-chain threats.
    /// @param reason Human-readable explanation recorded in the GuardianPaused event.
    function pauseByGuardian(string calldata reason) external onlyOwnerOrGuardian whenNotPaused {
        paused = true;
        emit GuardianPaused(msg.sender, reason, block.timestamp);
    }

    /// @notice Resume normal vault operations (owner only).
    function unpause() external onlyOwner whenPaused {
        paused = false;
        emit VaultUnpaused(msg.sender, block.timestamp);
    }

    /// @notice Sweep all ETH out of a paused vault to a safe recovery address.
    /// @param recipient Safe destination wallet for rescued funds.
    function emergencyRescue(address payable recipient)
        external
        onlyOwnerOrGuardian
        whenPaused
        nonReentrant
    {
        if (recipient == address(0)) revert ZeroAddress();

        uint256 amount = address(this).balance;
        if (amount == 0) revert ZeroAmount();

        (bool success, ) = recipient.call{value: amount}("");
        if (!success) revert TransferFailed();

        emit EmergencyRescued(msg.sender, recipient, amount);
    }

    /// @notice Emit an on-chain security telemetry alert for live demos and audit trails.
    /// @param actor Suspected address associated with anomalous activity.
    /// @param category Threat classification label (e.g., "WHALE_DRAIN", "FLASH_LOAN_ANOMALY").
    /// @param severityScore Normalized risk score between 0 and 100.
    function flagSuspiciousActivity(
        address actor,
        string calldata category,
        uint256 severityScore
    ) external onlyOwnerOrGuardian {
        if (actor == address(0)) revert ZeroAddress();
        if (severityScore > 100) revert InvalidSeverityScore(severityScore);

        emit SuspiciousActivityFlagged(
            msg.sender,
            actor,
            category,
            severityScore,
            block.timestamp
        );
    }

    // -------------------------------------------------------------------------
    // View Helpers
    // -------------------------------------------------------------------------
    /// @notice Returns the total ETH balance currently held by this vault contract.
    function getVaultBalance() external view returns (uint256) {
        return address(this).balance;
    }

    /// @notice Returns the remaining withdrawal allowance for the current 24-hour window.
    function getRemainingDailyLimit() external view returns (uint256) {
        if (block.timestamp >= lastResetTimestamp + 1 days) {
            return dailyWithdrawLimit;
        }
        return dailyWithdrawLimit > withdrawnToday ? dailyWithdrawLimit - withdrawnToday : 0;
    }

    // -------------------------------------------------------------------------
    // Fallback & Internals
    // -------------------------------------------------------------------------
    receive() external payable whenNotPaused nonReentrant {
        _deposit(msg.sender, msg.value);
    }

    function _deposit(address sender, uint256 amount) internal {
        if (amount == 0) revert ZeroAmount();
        balances[sender] += amount;
        emit Deposited(sender, amount, balances[sender]);
    }

    function _refreshDailyWindow() internal {
        if (block.timestamp >= lastResetTimestamp + 1 days) {
            withdrawnToday = 0;
            lastResetTimestamp = block.timestamp;
        }
    }
}
