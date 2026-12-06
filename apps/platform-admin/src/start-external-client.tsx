/** 与external-client-main成对选择；复用原账户/权限/业务菜单，仅增客户管理页。 */
import { ExternalCustomersPage } from "@rental-os/platform-admin/external-customers";
import { createPublicAdminApp } from "./App";
import { mountPublicAdmin } from "./main";

mountPublicAdmin(createPublicAdminApp(undefined, undefined, undefined, ExternalCustomersPage));
