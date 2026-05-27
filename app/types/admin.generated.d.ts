/* eslint-disable eslint-comments/disable-enable-pair */
/* eslint-disable eslint-comments/no-unlimited-disable */
/* eslint-disable */
import type * as AdminTypes from './admin.types.d.ts';

export type TadaRecentOrdersQueryVariables = AdminTypes.Exact<{
  query: AdminTypes.Scalars['String']['input'];
  first: AdminTypes.Scalars['Int']['input'];
}>;


export type TadaRecentOrdersQuery = { orders: { nodes: Array<(
      Pick<AdminTypes.Order, 'id'>
      & { lineItems: { nodes: Array<{ customAttributes: Array<Pick<AdminTypes.Attribute, 'key' | 'value'>> }> } }
    )> } };

export type TadaStagedUploadsCreateMutationVariables = AdminTypes.Exact<{
  input: Array<AdminTypes.StagedUploadInput> | AdminTypes.StagedUploadInput;
}>;


export type TadaStagedUploadsCreateMutation = { stagedUploadsCreate?: AdminTypes.Maybe<{ stagedTargets?: AdminTypes.Maybe<Array<(
      Pick<AdminTypes.StagedMediaUploadTarget, 'url' | 'resourceUrl'>
      & { parameters: Array<Pick<AdminTypes.StagedUploadParameter, 'name' | 'value'>> }
    )>>, userErrors: Array<Pick<AdminTypes.UserError, 'field' | 'message'>> }> };

export type TadaFileCreateMutationVariables = AdminTypes.Exact<{
  files: Array<AdminTypes.FileCreateInput> | AdminTypes.FileCreateInput;
}>;


export type TadaFileCreateMutation = { fileCreate?: AdminTypes.Maybe<{ files?: AdminTypes.Maybe<Array<Pick<AdminTypes.ExternalVideo, 'id' | 'fileStatus'> | Pick<AdminTypes.GenericFile, 'id' | 'fileStatus'> | (
      Pick<AdminTypes.MediaImage, 'id' | 'fileStatus'>
      & { image?: AdminTypes.Maybe<Pick<AdminTypes.Image, 'url'>> }
    ) | Pick<AdminTypes.Model3d, 'id' | 'fileStatus'> | Pick<AdminTypes.Video, 'id' | 'fileStatus'>>>, userErrors: Array<Pick<AdminTypes.FilesUserError, 'field' | 'message'>> }> };

export type TadaFileQueryVariables = AdminTypes.Exact<{
  id: AdminTypes.Scalars['ID']['input'];
}>;


export type TadaFileQuery = { node?: AdminTypes.Maybe<(
    Pick<AdminTypes.MediaImage, 'id' | 'fileStatus'>
    & { image?: AdminTypes.Maybe<Pick<AdminTypes.Image, 'url'>> }
  )> };

interface GeneratedQueryTypes {
  "#graphql\n  query tadaRecentOrders($query: String!, $first: Int!) {\n    orders(first: $first, query: $query, sortKey: UPDATED_AT, reverse: true) {\n      nodes {\n        id\n        lineItems(first: 50) {\n          nodes {\n            customAttributes { key value }\n          }\n        }\n      }\n    }\n  }\n": {return: TadaRecentOrdersQuery, variables: TadaRecentOrdersQueryVariables},
  "#graphql\n  query tadaFile($id: ID!) {\n    node(id: $id) {\n      ... on MediaImage {\n        id\n        fileStatus\n        image { url }\n      }\n    }\n  }\n": {return: TadaFileQuery, variables: TadaFileQueryVariables},
}

interface GeneratedMutationTypes {
  "#graphql\n  mutation tadaStagedUploadsCreate($input: [StagedUploadInput!]!) {\n    stagedUploadsCreate(input: $input) {\n      stagedTargets {\n        url\n        resourceUrl\n        parameters { name value }\n      }\n      userErrors { field message }\n    }\n  }\n": {return: TadaStagedUploadsCreateMutation, variables: TadaStagedUploadsCreateMutationVariables},
  "#graphql\n  mutation tadaFileCreate($files: [FileCreateInput!]!) {\n    fileCreate(files: $files) {\n      files {\n        id\n        fileStatus\n        ... on MediaImage { image { url } }\n      }\n      userErrors { field message }\n    }\n  }\n": {return: TadaFileCreateMutation, variables: TadaFileCreateMutationVariables},
}
declare module '@shopify/admin-api-client' {
  type InputMaybe<T> = AdminTypes.InputMaybe<T>;
  interface AdminQueries extends GeneratedQueryTypes {}
  interface AdminMutations extends GeneratedMutationTypes {}
}
