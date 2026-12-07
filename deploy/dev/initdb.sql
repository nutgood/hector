create role hector_owner login password 'hector';
create role hector_app login password 'hector';
create role hector_auth login password 'hector';
create database hector owner hector_owner;
