// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title MockRiskToken
/// @notice Standalone ERC-20 testnet token ("AEGIS-TEST" / "AGST") with a public faucet
///         and explicit approval revocation for testing unlimited approval detection.
contract MockRiskToken {
    // -------------------------------------------------------------------------
    // Custom Errors
    // -------------------------------------------------------------------------
    error ZeroAddress();
    error ZeroAmount();
    error InsufficientBalance(uint256 requested, uint256 available);
    error InsufficientAllowance(uint256 requested, uint256 available);
    error FaucetLimitExceeded(uint256 requested, uint256 maxAllowed);

    // -------------------------------------------------------------------------
    // ERC-20 Metadata & State
    // -------------------------------------------------------------------------
    string public constant name = "AEGIS-TEST";
    string public constant symbol = "AGST";
    uint8 public constant decimals = 18;
    uint256 public constant MAX_FAUCET_AMOUNT = 100_000 * 1e18;

    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    // -------------------------------------------------------------------------
    // Standard ERC-20 Events
    // -------------------------------------------------------------------------
    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    // -------------------------------------------------------------------------
    // Constructor
    // -------------------------------------------------------------------------
    /// @param initialSupply Initial token supply (in 18-decimal base units) minted to deployer.
    constructor(uint256 initialSupply) {
        if (initialSupply > 0) {
            totalSupply = initialSupply;
            balanceOf[msg.sender] = initialSupply;
            emit Transfer(address(0), msg.sender, initialSupply);
        }
    }

    // -------------------------------------------------------------------------
    // Public Functions
    // -------------------------------------------------------------------------
    /// @notice Mint testnet tokens to the caller up to MAX_FAUCET_AMOUNT per call.
    function faucet(uint256 amount) external returns (bool) {
        if (amount == 0) revert ZeroAmount();
        if (amount > MAX_FAUCET_AMOUNT) {
            revert FaucetLimitExceeded(amount, MAX_FAUCET_AMOUNT);
        }

        totalSupply += amount;
        balanceOf[msg.sender] += amount;

        emit Transfer(address(0), msg.sender, amount);
        return true;
    }

    /// @notice Set spending allowance for `spender` (supports type(uint256).max for unlimited approval demos).
    function approve(address spender, uint256 value) external returns (bool) {
        if (spender == address(0)) revert ZeroAddress();

        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    /// @notice Convenience helper to zero out an existing approval for `spender`.
    function revokeApproval(address spender) external returns (bool) {
        if (spender == address(0)) revert ZeroAddress();

        allowance[msg.sender][spender] = 0;
        emit Approval(msg.sender, spender, 0);
        return true;
    }

    /// @notice Transfer `value` tokens from caller to `to`.
    function transfer(address to, uint256 value) external returns (bool) {
        _transfer(msg.sender, to, value);
        return true;
    }

    /// @notice Transfer `value` tokens from `from` to `to` using caller's allowance.
    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        uint256 currentAllowance = allowance[from][msg.sender];
        if (currentAllowance != type(uint256).max) {
            if (currentAllowance < value) {
                revert InsufficientAllowance(value, currentAllowance);
            }
            unchecked {
                allowance[from][msg.sender] = currentAllowance - value;
            }
        }

        _transfer(from, to, value);
        return true;
    }

    // -------------------------------------------------------------------------
    // Internals
    // -------------------------------------------------------------------------
    function _transfer(address from, address to, uint256 value) internal {
        if (from == address(0) || to == address(0)) revert ZeroAddress();

        uint256 fromBalance = balanceOf[from];
        if (fromBalance < value) {
            revert InsufficientBalance(value, fromBalance);
        }

        unchecked {
            balanceOf[from] = fromBalance - value;
            balanceOf[to] += value;
        }

        emit Transfer(from, to, value);
    }
}
