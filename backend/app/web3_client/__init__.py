"""Web3 testnet client and ABI utilities for AegisAgent."""

from app.web3_client.abi_loader import (
    TOKEN_FALLBACK_ABI,
    VAULT_FALLBACK_ABI,
    encode_calldata,
    function_selector,
    keccak256,
    keccak256_hex,
    load_abi,
    load_token_abi,
    load_vault_abi,
    normalize_hex_address,
)
from app.web3_client.client import Web3TestnetClient, web3_client

__all__ = [
    "TOKEN_FALLBACK_ABI",
    "VAULT_FALLBACK_ABI",
    "Web3TestnetClient",
    "encode_calldata",
    "function_selector",
    "keccak256",
    "keccak256_hex",
    "load_abi",
    "load_token_abi",
    "load_vault_abi",
    "normalize_hex_address",
    "web3_client",
]
