
def validate_order(order):
    errors = []
    warnings = []

    # Check mandatory information
    required_fields = [
        "customer",
        "country",
        "number_quantity",
        "service_profile"
    ]

    for field in required_fields:
        if not order.get(field):
            errors.append(f"Missing required field: {field}")

    # Demo business rules (configurable examples)
    if order.get("country"):
        supported_countries = [
            "France",
            "Germany",
            "United Kingdom"
        ]

        if order["country"] not in supported_countries:
            errors.append("Country is not supported in this demo.")

    if order.get("number_quantity") is not None:
        if not isinstance(order["number_quantity"], int):
            errors.append("Number quantity must be a whole number.")
        elif order["number_quantity"] <= 0:
            errors.append("Number quantity must be greater than zero.")
        elif order["number_quantity"] > 500:
            errors.append("Number quantity exceeds the demo limit of 500.")

    if order.get("service_profile"):
        supported_profiles = ["Premium", "Standard"]

        if order["service_profile"] not in supported_profiles:
            errors.append("Invalid service profile.")

    return {
        "valid": len(errors) == 0,
        "errors": errors,
        "warnings": warnings
    }
