import type { ComponentType } from "react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { AddressBooksPage, OrganizationAddressDetail, OrganizationAddressEditor, OrganizationAddressesPage } from "./addresses";
import { permit } from "./shared";
export function customerProfilePages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "customer-address-books", path: "/customer-address-books", title: "客户地址簿", menu: { order: 24 }, permissions: permit("addresses:read"), component: AddressBooksPage },
    { id: "customer-addresses", path: "/customer-address-books/:enterpriseId/:customerId", title: "组织地址簿", parent: "customer-address-books", permissions: permit("addresses:read"), component: OrganizationAddressesPage },
    { id: "customer-address-create", path: "/customer-address-books/:enterpriseId/:customerId/new", title: "新增地址", parent: "customer-addresses", permissions: permit("addresses:manage"), component: OrganizationAddressEditor },
    { id: "customer-address-detail", path: "/customer-address-books/:enterpriseId/:customerId/:recordId", title: "地址详情", parent: "customer-addresses", permissions: permit("addresses:read"), component: OrganizationAddressDetail },
    { id: "customer-address-edit", path: "/customer-address-books/:enterpriseId/:customerId/:recordId/edit", title: "编辑地址", parent: "customer-addresses", permissions: permit("addresses:manage"), component: OrganizationAddressEditor }
  ];
}
